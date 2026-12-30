'use strict';

// Somas das transações calculadas diretamente do backup, sem passar pela transformação: é a
// referência independente com que se compara o que ficou na base de dados. Trabalha em
// cêntimos para não acumular erros de vírgula flutuante.
const TRANSACTION_TYPES = ['compra', 'venda', 'receita', 'despesa'];

const rawNumber = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  return Number.isFinite(number) ? number : null;
};

const expectedTransactionTotals = (backup) => {
  const totals = {};
  for (const { data } of backup.collections.transactions || []) {
    const value = rawNumber(data.valor);
    if (!TRANSACTION_TYPES.includes(data.tipo) || value === null) continue;
    const entry = totals[data.tipo] || (totals[data.tipo] = { count: 0, cents: 0 });
    entry.count += 1;
    entry.cents += Math.round(Math.abs(value) * 100);
  }
  return Object.fromEntries(
    Object.keys(totals).sort().map((tipo) => [tipo, { count: totals[tipo].count, sum: (totals[tipo].cents / 100).toFixed(2) }])
  );
};

// Campos que passam do backup para a base de dados sem transformação nenhuma (ou só com o
// valor absoluto). A verificação compara-os diretamente com o documento original, sem passar
// por src/transform.js: apanha um erro de mapeamento (uma coluna trocada) que a comparação com
// o backup já transformado deixaria passar.
const RAW_CHECKS = [
  { collection: 'cars', table: 'cars', field: 'ano', column: 'ano' },
  { collection: 'cars', table: 'cars', field: 'km', column: 'km' },
  { collection: 'cars', table: 'cars', field: 'preco', column: 'preco' },
  { collection: 'cars', table: 'cars', field: 'vendido', column: 'vendido' },
  { collection: 'clients', table: 'clients', field: 'carsPurchased', column: 'purchases_count' },
  { collection: 'partners', table: 'partners', field: 'totalCars', column: 'cars_count' },
  { collection: 'transactions', table: 'transactions', field: 'valor', column: 'valor', absolute: true },
  { collection: 'transactions', table: 'transactions', field: 'tipo', column: 'tipo' },
];

// O valor original de um campo, se for dos que se comparam tal e qual: número (também quando
// está guardado como texto), booleano ou texto simples. Devolve undefined para os outros, que
// ficam de fora da comparação.
const rawComparable = (value, { absolute = false } = {}) => {
  if (typeof value === 'boolean') return String(value);
  const number = typeof value === 'number' || (typeof value === 'string' && /^-?\d+([.,]\d+)?$/.test(value))
    ? rawNumber(value)
    : null;
  if (number !== null) return String(Math.round((absolute ? Math.abs(number) : number) * 100));
  if (typeof value === 'string' && value !== '' && value === value.trim() && !/[&<>]/.test(value)) return value;
  return undefined;
};

const databaseComparable = (value) => {
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'number') return String(Math.round(value * 100));
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value)) return String(Math.round(Number(value) * 100));
  return value;
};

module.exports = { expectedTransactionTotals, RAW_CHECKS, rawComparable, databaseComparable };
