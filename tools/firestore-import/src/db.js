'use strict';

// Escrita e verificação no PostgreSQL do catalog-backend. O esquema é o do Flyway (V1 a V3):
// este código nunca cria nem altera tabelas.

const { Client, types } = require('pg');
const { TABLE_ORDER } = require('./transform');
const { firestoreUuid } = require('./uuid5');
const { RAW_CHECKS, rawComparable, databaseComparable } = require('./totals');

// DATE como texto "AAAA-MM-DD" (por omissão o pg devolve um Date no fuso da máquina) e NUMERIC
// como texto, para comparar sem arredondamentos.
types.setTypeParser(1082, (value) => value);
types.setTypeParser(1700, (value) => value);

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1'];

// Cria o cliente sem ligar. host e database são os que o pg vai mesmo usar (já com o que venha
// em parâmetros como ?host= ou em variáveis PGHOST), e não uma leitura à parte do endereço.
const createClient = (connectionString) => new Client({ connectionString });

// Para onde aponta a ligação, sem utilizador nem password. «Local» quer dizer só que o
// servidor está nesta máquina: um túnel para outra base de dados também aparece como local.
const describeTarget = (client) => ({
  host: client.host,
  database: client.database,
  isLocal: LOCAL_HOSTS.includes(client.host),
});

// Os erros do PostgreSQL podem citar o valor recusado. Fica a tabela, o id e a mensagem sem
// o que vem entre aspas.
const describeRowError = (table, row, error) => {
  const safeMessage = String(error.message).replace(/"[^"]*"/g, '"..."');
  const where = [error.column && `coluna ${error.column}`, error.constraint && `restrição ${error.constraint}`]
    .filter(Boolean)
    .join(', ');
  return new Error(
    `Falhou a gravação em ${table}, id ${row.id} (${error.code || 'sem código'}${where ? `, ${where}` : ''}): ${safeMessage}`
  );
};

const assertSchema = async (client) => {
  const { rows } = await client.query(
    `SELECT count(*)::int AS found FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND (table_name, column_name) IN (('app_users', 'auth_subject'), ('leads', 'status'), ('cars', 'client_id'))`
  );
  if (rows[0].found !== 3) {
    throw new Error(
      'A base de dados não tem o esquema do catalog-backend (V1 a V3). Arranca o backend contra ela primeiro, para o Flyway o criar.'
    );
  }
};

const upsertById = async (client, table, row) => {
  const columns = Object.keys(row);
  const placeholders = columns.map((_, index) => `$${index + 1}`);
  const updates = columns.filter((column) => column !== 'id').map((column) => `${column} = EXCLUDED.${column}`);
  await client.query(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders.join(', ')})
     ON CONFLICT (id) DO UPDATE SET ${updates.join(', ')}`,
    columns.map((column) => row[column])
  );
};

// app_users tem auth_subject único e o back-office pode já ter registado o perfil (o primeiro
// admin regista-se ao entrar). Nesse caso atualiza-se o perfil que existe, sem lhe mudar o id.
const upsertUser = async (client, row) => {
  const updated = await client.query(
    `UPDATE app_users SET auth_subject = $2, email = $3, name = $4, role = $5, active = $6, updated_at = $7
      WHERE id = $1 OR auth_subject = $2`,
    [row.id, row.auth_subject, row.email, row.name, row.role, row.active, row.updated_at]
  );
  if (updated.rowCount === 0) await upsertById(client, 'app_users', row);
};

// Grava tudo numa única transação: ou entra tudo, ou não entra nada. Pode correr várias vezes:
// os ids vêm dos ids do Firestore (UUID v5), por isso a segunda execução atualiza as mesmas
// linhas em vez de as duplicar.
const applyTables = async (client, tables) => {
  await client.query('BEGIN');
  try {
    for (const table of TABLE_ORDER) {
      for (const row of tables[table]) {
        try {
          if (table === 'app_users') await upsertUser(client, row);
          else await upsertById(client, table, row);
        } catch (error) {
          throw describeRowError(table, row, error);
        }
      }
    }
    // Fotos que saíram de um carro entre dois backups: a lista de fotos de um carro importado
    // é a do backup.
    await client.query(
      'DELETE FROM car_images WHERE car_id = ANY($1::uuid[]) AND NOT (id = ANY($2::uuid[]))',
      [tables.cars.map((car) => car.id), tables.car_images.map((image) => image.id)]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
};

const sameValue = (expected, actual) => {
  if (expected === null || actual === null) return expected === actual;
  if (actual instanceof Date) return actual.getTime() === new Date(expected).getTime();
  return String(expected) === String(actual);
};

// Compara, linha a linha e coluna a coluna, o que está na base de dados com o que o backup
// transformado diz que devia estar. Os problemas levam tabela, id e coluna, nunca valores.
const verifyTables = async (client, tables) => {
  const result = { tables: {}, problems: [], staleImportedRows: {} };
  for (const table of TABLE_ORDER) {
    const expectedRows = tables[table];
    const ids = expectedRows.map((row) => row.id);
    const found = new Map();
    if (ids.length > 0) {
      const lookup = table === 'app_users'
        ? await client.query('SELECT * FROM app_users WHERE auth_subject = ANY($1::text[])', [expectedRows.map((row) => row.auth_subject)])
        : await client.query(`SELECT * FROM ${table} WHERE id = ANY($1::uuid[])`, [ids]);
      for (const row of lookup.rows) found.set(table === 'app_users' ? row.auth_subject : row.id, row);
    }
    let matching = 0;
    for (const expected of expectedRows) {
      const actual = found.get(table === 'app_users' ? expected.auth_subject : expected.id);
      if (!actual) {
        result.problems.push({ table, id: expected.id, problem: 'linha em falta' });
        continue;
      }
      // Num perfil que já existia o id e a data de criação são os do perfil existente.
      const skipped = table === 'app_users' ? ['id', 'created_at'] : [];
      const different = Object.keys(expected).filter(
        (column) => !skipped.includes(column) && !sameValue(expected[column], actual[column])
      );
      if (different.length === 0) matching += 1;
      else result.problems.push({ table, id: expected.id, problem: `colunas diferentes: ${different.join(', ')}` });
    }
    result.tables[table] = { expected: expectedRows.length, matching };

    // Linhas de importações anteriores (id de versão 5) que já não vêm no backup. Só se
    // contam: o importador nunca apaga dados (a exceção são as fotos, acima).
    if (table !== 'app_users') {
      const stale = await client.query(
        `SELECT count(*)::int AS total FROM ${table}
          WHERE substring(id::text from 15 for 1) = '5' AND NOT (id = ANY($1::uuid[]))`,
        [ids]
      );
      if (stale.rows[0].total > 0) result.staleImportedRows[table] = stale.rows[0].total;
    }
  }
  return result;
};

// Somas das transações importadas, por tipo, lidas da base de dados.
const transactionTotals = async (client, tables) => {
  const { rows } = await client.query(
    `SELECT tipo, count(*)::int AS total, coalesce(sum(valor), 0)::text AS soma
       FROM transactions WHERE id = ANY($1::uuid[]) GROUP BY tipo ORDER BY tipo`,
    [tables.transactions.map((row) => row.id)]
  );
  return Object.fromEntries(rows.map((row) => [row.tipo, { count: row.total, sum: row.soma }]));
};

// Comparação direta entre o backup original e a base de dados, campo a campo, para os campos
// de RAW_CHECKS (ver src/totals.js). Não usa o resultado da transformação.
const rawFieldChecks = async (client, backup) => {
  const result = { compared: 0, mismatches: [] };
  for (const check of RAW_CHECKS) {
    const documents = backup.collections[check.collection] || [];
    const ids = documents.map((document) => firestoreUuid(check.collection, document.id));
    if (ids.length === 0) continue;
    const { rows } = await client.query(
      `SELECT id, ${check.column} AS value FROM ${check.table} WHERE id = ANY($1::uuid[])`,
      [ids]
    );
    const stored = new Map(rows.map((row) => [row.id, row.value]));
    documents.forEach((document, index) => {
      const expected = rawComparable(document.data?.[check.field], check);
      if (expected === undefined || !stored.has(ids[index])) return;
      result.compared += 1;
      if (databaseComparable(stored.get(ids[index])) !== expected) {
        result.mismatches.push({ collection: check.collection, id: document.id, field: check.field });
      }
    });
  }
  return result;
};

module.exports = {
  createClient, describeTarget, assertSchema, applyTables, verifyTables, transactionTotals, rawFieldChecks,
};
