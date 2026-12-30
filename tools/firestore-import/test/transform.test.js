'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { transformBackup, toDateOnly } = require('../src/transform');
const { expectedTransactionTotals } = require('../src/totals');
const { firestoreUuid } = require('../src/uuid5');
const { buildBackup, USER_MAP } = require('./fixture');

const run = () => transformBackup(buildBackup(), { userMap: USER_MAP });
const byId = (rows, collection, id) => rows.find((row) => row.id === firestoreUuid(collection, id));

test('recusa um backup que não seja do formato 2', () => {
  assert.throws(() => transformBackup({ formatVersion: 1, collections: {} }), /formato 2/);
});

test('ids e referências são UUID v5 do id do Firestore', () => {
  const { tables } = run();
  const car = byId(tables.cars, 'cars', 'carAAAAAAAAAAAAAAAA1');
  assert.equal(car.client_id, firestoreUuid('clients', 'clientAAAAAAAAAAAAA1'));
  const sale = byId(tables.transactions, 'transactions', 'txAAAAAAAAAAAAAAAAA2');
  assert.equal(sale.car_id, car.id);
  assert.equal(sale.client_id, car.client_id);
  assert.equal(byId(tables.cars, 'cars', 'carAAAAAAAAAAAAAAAA2').partner_id, firestoreUuid('partners', 'partnerAAAAAAAAAAAAA1'));
});

test('transformar duas vezes dá exatamente as mesmas linhas', () => {
  assert.deepEqual(run().tables, run().tables);
});

test('Timestamps passam a instantes e as datas sem hora ficam no dia de Lisboa', () => {
  const { tables } = run();
  const car = byId(tables.cars, 'cars', 'carAAAAAAAAAAAAAAAA1');
  assert.equal(car.created_at, '2026-01-10T08:00:00.000Z');
  assert.equal(car.updated_at, car.created_at);
  assert.equal(car.data_venda, '2026-03-15T23:30:00.000Z');
  assert.equal(car.data_compra, '2026-01-10');
  // 23:30 UTC de 15 de março ainda é dia 15 em Lisboa; no verão (UTC+1) já seria o dia seguinte.
  assert.equal(byId(tables.transactions, 'transactions', 'txAAAAAAAAAAAAAAAAA2').data, '2026-03-15');
  assert.equal(toDateOnly('2026-07-15T23:30:00.000Z'), '2026-07-16');
  assert.equal(byId(tables.leads, 'leads', 'leadAAAAAAAAAAAAAAA2').follow_up_date, '2026-06-10');
});

test('valores negativos passam a positivos e as somas por tipo mantêm-se', () => {
  const backup = buildBackup();
  const { tables, report } = transformBackup(backup, { userMap: USER_MAP });
  assert.equal(byId(tables.transactions, 'transactions', 'txAAAAAAAAAAAAAAAAA1').valor, '20000.00');
  assert.equal(byId(tables.transactions, 'transactions', 'txAAAAAAAAAAAAAAAAA3').valor, '150.45');
  assert.equal(report.adjustments['transactions: valor negativo passou a positivo (o sentido vem do tipo)'], 2);

  const sums = {};
  for (const row of tables.transactions) sums[row.tipo] = (sums[row.tipo] || 0) + Math.round(Number(row.valor) * 100);
  const expected = expectedTransactionTotals(backup);
  assert.deepEqual(Object.keys(expected), ['compra', 'despesa', 'receita', 'venda']);
  for (const [tipo, entry] of Object.entries(expected)) assert.equal((sums[tipo] / 100).toFixed(2), entry.sum);
  assert.deepEqual(expected.despesa, { count: 1, sum: '150.45' });
});

test('contadores carsPurchased e totalCars passam para purchases_count e cars_count', () => {
  const { tables } = run();
  assert.equal(tables.clients[0].purchases_count, 1);
  assert.equal(tables.partners[0].cars_count, 2);
  assert.equal(tables.partners[0].total_commission, '1500.50');
});

test('as entidades HTML dos textos são convertidas', () => {
  const { tables, report } = run();
  assert.equal(byId(tables.cars, 'cars', 'carAAAAAAAAAAAAAAAA1').descricao, 'Revis/o feita <ok>');
  assert.equal(tables.clients[0].address, 'Rua A/B');
  assert.equal(tables.clients[0].notes, 'Disse "ligar" depois');
  assert.equal(report.adjustments['clients: entidades HTML convertidas em notes'], 1);
});

test('as imagens passam para car_images pela ordem, com a miniatura da mesma posição', () => {
  const { tables } = run();
  const carId = firestoreUuid('cars', 'carAAAAAAAAAAAAAAAA1');
  const images = tables.car_images.filter((image) => image.car_id === carId);
  assert.deepEqual(images.map((image) => [image.position, image.url, image.thumbnail_url]), [
    [0, 'https://img.example/1.jpg', 'https://img.example/1t.jpg'],
    [1, 'https://img.example/2.jpg', null],
  ]);
  assert.equal(new Set(tables.car_images.map((image) => image.id)).size, tables.car_images.length);
});

test('authId passa a auth_subject pelo mapa, por authId ou por email', () => {
  const { tables, report } = run();
  assert.deepEqual(tables.app_users.map((user) => [user.auth_subject, user.role, user.active]), [
    ['auth0|admin1', 'admin', true],
    ['auth0|user2', 'user', false],
  ]);
  assert.ok(report.rejected.some((item) => item.collection === 'users' && item.id === 'userAAAAAAAAAAAAAAA3'));
});

test('transações de venda de um carro ficam marcadas como de sistema; as outras não', () => {
  const { tables } = run();
  assert.equal(byId(tables.transactions, 'transactions', 'txAAAAAAAAAAAAAAAAA2').system_generated, true);
  assert.equal(byId(tables.transactions, 'transactions', 'txAAAAAAAAAAAAAAAAA1').system_generated, false);
  assert.equal(byId(tables.transactions, 'transactions', 'txAAAAAAAAAAAAAAAAA4').system_generated, false);
});

test('nada se descarta em silêncio: campos, coleções, referências e documentos ficam no relatório', () => {
  const { tables, report } = run();
  assert.deepEqual(report.unmappedFields, { 'clients.city': 1, 'cars.legacyField': 1, 'users.requiresPasswordChange': 1 });
  assert.deepEqual(report.unmappedCollections, { settings: 1 });

  // Documentos que não puderam ser importados.
  assert.deepEqual(report.rejected.map((item) => `${item.collection}/${item.id}`).sort(), [
    'cars/carSemPrecoAAAAAAAA3',
    'transactions/txAAAAAAAAAAAAAAAAA5',
    'users/userAAAAAAAAAAAAAAA3',
  ]);
  assert.equal(report.collections.cars.documents, 3);
  assert.equal(report.collections.cars.rejected, 1);
  assert.equal(report.tables.cars, 2);
  assert.equal(tables.cars.length, 2);

  // Referências partidas ficam vazias e avisadas; o texto do carro no lead mantém-se.
  assert.equal(byId(tables.cars, 'cars', 'carAAAAAAAAAAAAAAAA2').client_id, null);
  const lead = byId(tables.leads, 'leads', 'leadAAAAAAAAAAAAAAA2');
  assert.equal(lead.car_id, null);
  assert.equal(lead.carro_marca, 'Audi');
  assert.equal(lead.status, 'ativo');
  assert.equal(lead.origem, 'backoffice');
  const warned = (collection, id) => report.warnings.filter((item) => item.collection === collection && item.id === id);
  assert.equal(warned('cars', 'carAAAAAAAAAAAAAAAA2').some((item) => item.message.includes('clienteId')), true);
  assert.equal(warned('leads', 'leadAAAAAAAAAAAAAAA2').length, 2);
});

test('o relatório não leva valores dos documentos', () => {
  const { report } = run();
  const text = JSON.stringify(report);
  for (const value of ['Ana Teste', 'rui@example.com', '912345678', '0044 20', 'auth0|', 'Quero ver']) {
    assert.equal(text.includes(value), false, `o relatório não devia conter "${value}"`);
  }
});

test('telefones fora do formato do back-office são importados como estão e contados', () => {
  const { tables, report } = run();
  assert.equal(tables.clients[0].phone, '0044 20 7946 0000');
  assert.equal(
    report.adjustments['clients: phone fora do formato que o back-office aceita ao editar (importado como está)'],
    1
  );
});

// Casos encontrados na revisão do importador.
const withChanges = (change) => {
  const backup = buildBackup();
  change(backup.collections);
  return transformBackup(backup, { userMap: { ...USER_MAP, firebaseUid3: 'auth0|admin1', firebaseUid4: 'auth0|user4' } });
};
const warningsOf = (report, collection, id) =>
  report.warnings.filter((item) => item.collection === collection && item.id === id).map((item) => item.message);

test('telefones de outro país com indicativo e números com espaços não são contados', () => {
  const { tables, report } = withChanges((collections) => {
    collections.clients[0].data.phone = '+44 (0)20 7946-0000';
    collections.partners[0].data.phone = '912 345 678';
  });
  assert.equal(tables.clients[0].phone, '+44 (0)20 7946-0000');
  assert.deepEqual(Object.keys(report.adjustments).filter((key) => key.includes('fora do formato')), []);
});

test('uma referência a um documento rejeitado fica vazia (senão a chave estrangeira falhava)', () => {
  const { tables, report } = withChanges((collections) => {
    collections.transactions.push({ id: 'txDoCarroRejeitado01', data: { tipo: 'compra', valor: 100, carroId: 'carSemPrecoAAAAAAAA3', data: '2026-01-01' } });
    collections.leads.push({ id: 'leadDoCarroRejeitado', data: { nome: 'Zé', telefone: '912345678', carroId: 'carSemPrecoAAAAAAAA3', status: 'ativo' } });
  });
  assert.equal(byId(tables.transactions, 'transactions', 'txDoCarroRejeitado01').car_id, null);
  assert.equal(byId(tables.leads, 'leads', 'leadDoCarroRejeitado').car_id, null);
  assert.equal(warningsOf(report, 'transactions', 'txDoCarroRejeitado01').some((message) => message.includes('carroId')), true);
  // Todas as referências que ficam apontam para linhas que vão mesmo ser gravadas.
  const carIds = new Set(tables.cars.map((car) => car.id));
  for (const row of [...tables.transactions, ...tables.leads]) assert.ok(row.car_id === null || carIds.has(row.car_id));
});

test('um utilizador sem nome fica com o email como nome, mas o email não vai para o relatório', () => {
  const { tables, report } = withChanges((collections) => {
    collections.users.push({ id: 'userSemNomeAAAAAAAA4', data: { authId: 'firebaseUid4', email: 'pessoa.real@example.com', role: 'user' } });
  });
  assert.equal(byId(tables.app_users, 'users', 'userSemNomeAAAAAAAA4').name, 'pessoa.real@example.com');
  assert.equal(JSON.stringify(report).includes('pessoa.real@example.com'), false);
  assert.equal(warningsOf(report, 'users', 'userSemNomeAAAAAAAA4').length, 1);
});

test('dois utilizadores com a mesma conta do Auth0: o segundo não é importado e fica no relatório', () => {
  const { tables, report } = withChanges(() => {});
  assert.equal(tables.app_users.filter((user) => user.auth_subject === 'auth0|admin1').length, 1);
  assert.ok(report.rejected.some((item) => item.id === 'userAAAAAAAAAAAAAAA3' && item.reason.includes('mesma conta')));
});

test('valores que não se conseguem converter ficam avisados, nunca desaparecem em silêncio', () => {
  const { tables, report } = withChanges((collections) => {
    collections.partners[0].data.totalCars = '3x';
    collections.partners[0].data.totalCommission = 'abc';
    collections.leads[1].data.followUpDate = 'amanhã';
    collections.leads[1].data.carroPreco = 'abc';
    collections.cars[0].data.dataCompra = '2026-13-45';
    collections.cars[0].data.images = 'nao-e-lista';
    collections.cars[1].data.descricao = { texto: 'objeto' };
    collections.cars[1].data.precoCompra = -500;
    collections.cars[1].data.km = 1e12;
  });
  assert.equal(tables.partners[0].cars_count, 0);
  assert.equal(tables.partners[0].total_commission, '0.00');
  assert.equal(warningsOf(report, 'partners', 'partnerAAAAAAAAAAAAA1').length, 2);
  const lead = byId(tables.leads, 'leads', 'leadAAAAAAAAAAAAAAA2');
  assert.equal(lead.follow_up_date, null);
  assert.equal(lead.carro_preco, null);
  assert.equal(warningsOf(report, 'leads', 'leadAAAAAAAAAAAAAAA2').filter((message) => message.includes('converter')).length, 2);
  const car = byId(tables.cars, 'cars', 'carAAAAAAAAAAAAAAAA1');
  assert.equal(car.data_compra, null);
  assert.equal(tables.car_images.filter((image) => image.car_id === car.id).length, 0);
  // Três avisos: a data impossível, as imagens que não são lista e a miniatura que ficou sem imagem.
  assert.deepEqual(warningsOf(report, 'cars', 'carAAAAAAAAAAAAAAAA1').map((message) => message.split(' ')[0]).sort(), ['dataCompra', 'há', 'images']);
  // Quilómetros fora do que a coluna aguenta: o carro não pode ser importado e fica rejeitado.
  assert.equal(byId(tables.cars, 'cars', 'carAAAAAAAAAAAAAAAA2'), undefined);
  assert.ok(report.rejected.some((item) => item.id === 'carAAAAAAAAAAAAAAAA2'));
});

test('um valor negativo fora das transações é importado como está, com aviso', () => {
  const { tables, report } = withChanges((collections) => { collections.cars[1].data.precoCompra = -500; });
  assert.equal(byId(tables.cars, 'cars', 'carAAAAAAAAAAAAAAAA2').preco_compra, '-500.00');
  assert.ok(warningsOf(report, 'cars', 'carAAAAAAAAAAAAAAAA2').some((message) => message.includes('negativo')));
});

test('uma coleção que não vem no backup fica avisada', () => {
  const { report } = withChanges((collections) => { delete collections.notifications; });
  assert.ok(report.warnings.some((item) => item.collection === 'notifications' && item.message.includes('não vem no backup')));
});

test('textos são cortados por caracteres, sem partir um emoji', () => {
  const { tables } = withChanges((collections) => { collections.cars[0].data.cor = `${'a'.repeat(49)}😀😀`; });
  assert.equal(byId(tables.cars, 'cars', 'carAAAAAAAAAAAAAAAA1').cor, `${'a'.repeat(49)}😀`);
});

test('valores em texto com vírgula entram nas somas de referência como na transformação', () => {
  const backup = buildBackup();
  backup.collections.transactions[3].data.valor = '300,50';
  const { tables } = transformBackup(backup, { userMap: USER_MAP });
  assert.equal(byId(tables.transactions, 'transactions', 'txAAAAAAAAAAAAAAAAA4').valor, '300.50');
  assert.deepEqual(expectedTransactionTotals(backup).receita, { count: 1, sum: '300.50' });
});

test('a comparação direta só usa valores que passam sem transformação', () => {
  const { rawComparable, databaseComparable } = require('../src/totals');
  assert.equal(rawComparable(-20000, { absolute: true }), databaseComparable('20000.00'));
  assert.equal(rawComparable(2020), databaseComparable(2020));
  assert.equal(rawComparable(true), databaseComparable(true));
  assert.equal(rawComparable('venda'), databaseComparable('venda'));
  assert.notEqual(rawComparable(2020), databaseComparable(2021));
  // Um número guardado como texto compara-se como número.
  assert.equal(rawComparable('2018'), databaseComparable(2018));
  assert.equal(rawComparable('9000'), databaseComparable('9000.00'));
  for (const value of ['', null, undefined, {}, NaN]) assert.equal(rawComparable(value), undefined);
  assert.equal(rawComparable(' x '), undefined);
  assert.equal(rawComparable('a&lt;b'), undefined);
});
