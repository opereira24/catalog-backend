#!/usr/bin/env node
'use strict';

// Importa o backup JSON do Firestore para o PostgreSQL do catalog-backend.
//
//   node src/import.js --backup <ficheiro.json>                    só transforma e gera o relatório
//   node src/import.js --backup <ficheiro.json> --apply            grava e verifica
//   node src/import.js --backup <ficheiro.json> --verify           só verifica (não grava)
//
// A ligação à base de dados vem da variável de ambiente DATABASE_URL e nunca é mostrada.

const fs = require('node:fs');
const path = require('node:path');
const { transformBackup } = require('./transform');
const { expectedTransactionTotals } = require('./totals');

const USAGE = `Uso: node src/import.js --backup <ficheiro.json> [opções]

  --backup <ficheiro>   backup do Firestore (formato 2, de dcbo/scripts/backup.js)
  --users <ficheiro>    mapa JSON de utilizadores: { "<authId do Firebase ou email>": "<sub do Auth0>" }
  --report <ficheiro>   onde gravar o relatório (por omissão data/relatorio-importacao.json)
  --apply               grava na base de dados de DATABASE_URL e verifica
  --verify              só verifica a base de dados de DATABASE_URL contra o backup
  --allow-remote        obrigatório com --apply quando a base de dados não é local
`;

const parseArgs = (argv) => {
  const options = { apply: false, verify: false, allowRemote: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') options.apply = true;
    else if (arg === '--verify') options.verify = true;
    else if (arg === '--allow-remote') options.allowRemote = true;
    else if (['--backup', '--users', '--report'].includes(arg) && argv[i + 1]) {
      options[arg.slice(2)] = argv[i + 1];
      i += 1;
    } else {
      throw new Error(`Argumento desconhecido ou sem valor: ${arg}`);
    }
  }
  if (!options.backup) throw new Error('Falta --backup <ficheiro.json>');
  return options;
};

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const printCounts = (title, counts) => {
  console.log(`\n${title}`);
  for (const [name, value] of Object.entries(counts)) {
    console.log(`  ${name.padEnd(48)} ${typeof value === 'object' ? JSON.stringify(value) : value}`);
  }
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  const backup = readJson(options.backup);
  const userMap = options.users ? readJson(options.users) : {};
  const { tables, report } = transformBackup(backup, { userMap });
  report.expectedTransactionTotals = expectedTransactionTotals(backup);

  printCounts('Documentos no backup', Object.fromEntries(
    Object.entries(report.collections).map(([name, entry]) => [name, `${entry.documents} (${entry.rejected} não importados)`])
  ));
  printCounts('Linhas a gravar', report.tables);
  if (Object.keys(report.unmappedCollections).length > 0) {
    printCounts('Coleções sem correspondência (não importadas)', report.unmappedCollections);
  }
  if (Object.keys(report.unmappedFields).length > 0) {
    printCounts('Campos sem correspondência (documentos que os têm)', report.unmappedFields);
  }
  if (Object.keys(report.adjustments).length > 0) printCounts('Ajustes feitos', report.adjustments);
  printCounts('Transações no backup, por tipo', report.expectedTransactionTotals);
  console.log(`\nAvisos: ${report.warnings.length}. Documentos não importados: ${report.rejected.length}.`);

  // O relatório da transformação fica escrito antes de tocar na base de dados: se a gravação
  // falhar, não fica no disco o relatório de uma execução anterior.
  const reportFile = options.report || path.join(__dirname, '..', 'data', 'relatorio-importacao.json');
  const writeReport = () => {
    fs.mkdirSync(path.dirname(reportFile), { recursive: true });
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  };
  writeReport();

  let failed = false;
  if (options.apply || options.verify) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('Falta a variável de ambiente DATABASE_URL');
    const db = require('./db');
    const client = db.createClient(connectionString);
    const target = db.describeTarget(client);
    console.log(`\nBase de dados: ${target.database} em ${target.host}`);
    if (options.apply && !target.isLocal && !options.allowRemote) {
      throw new Error('A base de dados não é local. Confirma o destino acima e repete com --allow-remote.');
    }
    await client.connect();
    try {
      await db.assertSchema(client);
      if (options.apply) {
        await db.applyTables(client, tables);
        console.log('Dados gravados.');
      }
      const verification = await db.verifyTables(client, tables);
      verification.transactionTotals = await db.transactionTotals(client, tables);
      verification.totalsMatch =
        JSON.stringify(verification.transactionTotals) === JSON.stringify(report.expectedTransactionTotals);
      verification.rawFieldChecks = await db.rawFieldChecks(client, backup);
      report.verification = { target: { host: target.host, database: target.database }, ...verification };

      printCounts('Verificação: linhas iguais ao backup', verification.tables);
      printCounts('Transações na base de dados, por tipo', verification.transactionTotals);
      if (Object.keys(verification.staleImportedRows).length > 0) {
        printCounts('Linhas de importações anteriores que já não estão no backup', verification.staleImportedRows);
      }
      const rawMismatches = verification.rawFieldChecks.mismatches.length;
      console.log(`\nCampos comparados diretamente com o backup original: ${verification.rawFieldChecks.compared} (${rawMismatches} diferentes)`);
      failed = verification.problems.length > 0 || !verification.totalsMatch || rawMismatches > 0;
      console.log(failed
        ? `\nVERIFICAÇÃO FALHOU: ${verification.problems.length} linhas com problemas; ${rawMismatches} campos diferentes do backup original; somas das transações ${verification.totalsMatch ? 'iguais' : 'DIFERENTES'}.`
        : '\nVerificação concluída: as linhas importadas e as somas das transações coincidem com o backup.');
      if (report.rejected.length > 0) {
        console.log(`ATENÇÃO: ${report.rejected.length} documentos do backup não foram importados. Estão no relatório, com o motivo.`);
      }
    } finally {
      await client.end();
    }
  } else {
    console.log('\nNada foi gravado (falta --apply).');
  }

  writeReport();
  console.log(`Relatório completo: ${reportFile}`);
  if (failed) process.exitCode = 1;
};

main().catch((error) => {
  console.error(`\nErro: ${error.message}`);
  process.exitCode = 1;
});
