'use strict';

// Transforma o backup JSON do Firestore (formato 2 de dcbo/scripts/backup.js) nas linhas das
// tabelas do catalog-backend. É uma função pura: não toca na base de dados. Tudo o que não tem
// correspondência, que foi ajustado ou que não pôde ser importado fica no relatório; nada se
// descarta em silêncio. O relatório nunca leva valores dos documentos, só nomes de campos, ids
// e contagens, para poder ser partilhado sem expor dados pessoais.

const { firestoreUuid } = require('./uuid5');

const TYPE_KEY = '__firestoreType';
const LISBON = 'Europe/Lisbon';

const TRANSACTION_TYPES = ['compra', 'venda', 'receita', 'despesa'];
const LEAD_STATUSES = [
  'ativo', 'contactado', 'test_drive_marcado', 'test_drive_realizado',
  'proposta_feita', 'negociacao', 'vendido', 'desistiu',
];
const LEAD_ORIGINS = ['website', 'website-contacto', 'backoffice'];
// Transações que o dcbo antigo criava sozinho ao vender um carro. Ficam marcadas como de
// sistema para a reversão da venda as apagar, como o dcbo antigo fazia.
const SALE_CATEGORIES = ['venda_veiculo', 'comissao_venda'];

// O dcbo antigo gravava os textos com estes caracteres escapados (sanitizeString).
const ENTITIES = {
  '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'", '&#39;': "'", '&#x2f;': '/', '&amp;': '&',
};
const ENTITY_PATTERN = /&(?:lt|gt|quot|amp|#x27|#39|#x2F);/gi;
const LEFTOVER_ENTITY_PATTERN = /&(?:[a-z]+|#\d+|#x[0-9a-f]+);/i;

// O formato de telefone que o catalog-backend aceita ao gravar pelo back-office
// (ClientRequest.PHONE_REGEXP): número português, ou de outro país como + seguido de 8 a 15
// algarismos. Testa-se depois da limpeza que o back-office faz antes de enviar (normalizePhone em
// dcbo/src/utils/validation.js, igual a PhoneNumbers.normalize no backend). A importação grava o
// telefone como está; o relatório conta os que ficam fora do formato, porque esses registos dão
// 400 ao serem editados sem o corrigir.
const BACKOFFICE_PHONE_PATTERN = /^((\+351)?[29]\d{8}|\+(?!351|0)\d{8,15})$/;

const normalizePhone = (phone) =>
  phone
    .replace(/[\s\p{Z}\p{Cf}]/gu, '')
    .replace(/^([(.-]*\+\d{1,3}[).-]*)\(0\)/, '$1')
    .replace(/[().-]/g, '');

const isBlank = (value) => value === undefined || value === null || value === '';

const createReport = (backup) => ({
  source: { projectId: backup.projectId || null, timestamp: backup.timestamp || null },
  collections: {},
  unmappedCollections: {},
  unmappedFields: {},
  adjustments: {},
  rejected: [],
  warnings: [],
});

class Context {
  constructor(report, collection) {
    this.report = report;
    this.collection = collection;
  }

  adjust(kind) {
    const key = `${this.collection}: ${kind}`;
    this.report.adjustments[key] = (this.report.adjustments[key] || 0) + 1;
  }

  warn(id, message) {
    this.report.warnings.push({ collection: this.collection, id, message });
  }

  reject(id, reason) {
    this.report.rejected.push({ collection: this.collection, id, reason });
  }
}

// ---------------------------------------------------------------------------- conversões

const timestampToDate = (value) => {
  if (value && typeof value === 'object' && value[TYPE_KEY] === 'timestamp') {
    return new Date(value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6));
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
};

const toTimestamp = (value) => {
  const date = timestampToDate(value);
  return date ? date.toISOString() : null;
};

const lisbonDate = (date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: LISBON, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

// Uma data sem hora (colunas DATE). "2026-01-10" e "2026-01-10T15:30" (sem fuso) ficam com o
// dia que lá está escrito; um instante passa para o dia em Lisboa, que é a regra do
// catalog-backend (TransactionRequest.TRANSACTION_ZONE).
const LOCAL_DATE_PATTERN = /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/;
const toDateOnly = (value) => {
  const local = typeof value === 'string' ? LOCAL_DATE_PATTERN.exec(value.trim()) : null;
  if (local) {
    // Recusa dias que não existem ("2026-13-45", "2026-02-30").
    const parsed = new Date(`${local[1]}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === local[1] ? local[1] : null;
  }
  const date = timestampToDate(value);
  return date ? lisbonDate(date) : null;
};

const toMoney = (value) => {
  if (isBlank(value)) return null;
  const number = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  if (!Number.isFinite(number)) return null;
  // Arredonda em cêntimos, pela mesma regra de src/totals.js.
  const cents = Math.round(Math.abs(number) * 100);
  return ((number < 0 ? -cents : cents) / 100).toFixed(2);
};

const toInteger = (value) => {
  if (isBlank(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : null;
};

const toBoolean = (value) => value === true || value === 'true';

// Limites das colunas: INTEGER e NUMERIC(12,2).
const MAX_URL_LENGTH = 1000;
const MAX_INTEGER = 2147483647;
const MAX_MONEY = 9999999999.99;

// As conversões abaixo recebem o contexto para deixar no relatório tudo o que não entra tal
// como estava: um valor que não se consegue converter nunca desaparece sem aviso.
const unusable = (ctx, id, field, replacement) => {
  ctx.warn(id, `${field} tem um valor que não foi possível converter: ficou ${replacement}`);
  return null;
};

const money = (ctx, id, field, value) => {
  if (isBlank(value)) return null;
  const converted = toMoney(value);
  if (converted === null || Math.abs(Number(converted)) > MAX_MONEY) return unusable(ctx, id, field, 'vazio');
  if (typeof value === 'string') ctx.adjust(`${field} estava guardado como texto e passou a número`);
  return converted;
};

// Dinheiro que nunca devia ser negativo (tudo menos o valor das transações). Importa-se como
// está, com aviso, para alguém decidir.
const positiveMoney = (ctx, id, field, value) => {
  const converted = money(ctx, id, field, value);
  if (converted !== null && Number(converted) < 0) ctx.warn(id, `${field} é negativo e foi importado como está`);
  return converted;
};

const integer = (ctx, id, field, value) => {
  if (isBlank(value)) return null;
  const converted = toInteger(value);
  if (converted === null || Math.abs(converted) > MAX_INTEGER) return unusable(ctx, id, field, 'vazio');
  return converted;
};

const counter = (ctx, id, field, value) => Math.max(0, integer(ctx, id, field, value) || 0);

const dateOnly = (ctx, id, field, value) => {
  if (isBlank(value)) return null;
  return toDateOnly(value) || unusable(ctx, id, field, 'vazio');
};

const instant = (ctx, id, field, value) => {
  if (isBlank(value)) return null;
  return toTimestamp(value) || unusable(ctx, id, field, 'vazio');
};

const decodeEntities = (text) => text.replace(ENTITY_PATTERN, (entity) => ENTITIES[entity.toLowerCase()]);

// Texto: tira as entidades HTML, apara e corta ao tamanho da coluna (avisando).
const toText = (ctx, id, field, value, { max = null } = {}) => {
  if (isBlank(value)) return null;
  if (typeof value === 'object') {
    ctx.warn(id, `${field} não é texto e ficou vazio`);
    return null;
  }
  let text = String(value);
  const decoded = decodeEntities(text);
  if (decoded !== text) {
    ctx.adjust(`entidades HTML convertidas em ${field}`);
    text = decoded;
  }
  if (LEFTOVER_ENTITY_PATTERN.test(text)) {
    ctx.warn(id, `${field} ainda tem uma entidade HTML que o importador não conhece`);
  }
  text = text.trim();
  if (text === '') return null;
  // Conta e corta por caracteres, como o PostgreSQL, para não partir um emoji a meio.
  const characters = Array.from(text);
  if (max !== null && characters.length > max) {
    ctx.warn(id, `${field} tinha ${characters.length} caracteres e foi cortado para ${max}`);
    text = characters.slice(0, max).join('');
  }
  return text;
};

const phoneText = (ctx, id, field, value, { required }) => {
  const phone = required
    ? requiredText(ctx, id, field, value, { max: 50 }, '')
    : toText(ctx, id, field, value, { max: 50 });
  if (phone && !BACKOFFICE_PHONE_PATTERN.test(normalizePhone(phone))) {
    ctx.adjust(`${field} fora do formato que o back-office aceita ao editar (importado como está)`);
  }
  return phone;
};

function requiredText(ctx, id, field, value, options, fallback) {
  const text = toText(ctx, id, field, value, options);
  if (text !== null) return text;
  // O valor por omissão não vai para o aviso: pode ser um dado pessoal (o email, no nome).
  ctx.warn(id, `${field} em falta: preenchido com um valor por omissão`);
  return fallback;
}

// ---------------------------------------------------------------------------- por coleção

// Cada coleção diz que campos do Firestore conhece (os que usa, mais os que deixa de fora de
// propósito). Qualquer outro campo vai para o relatório como "sem correspondência".
const reportUnmapped = (report, collection, documents, knownFields) => {
  const known = new Set(knownFields);
  for (const { data } of documents) {
    for (const field of Object.keys(data || {})) {
      if (!known.has(field)) {
        const key = `${collection}.${field}`;
        report.unmappedFields[key] = (report.unmappedFields[key] || 0) + 1;
      }
    }
  }
};

const timestamps = (ctx, id, data, fallback) => {
  const updatedAt = instant(ctx, id, 'updatedAt', data.updatedAt);
  let createdAt = instant(ctx, id, 'createdAt', data.createdAt);
  if (!createdAt) {
    createdAt = updatedAt || fallback;
    ctx.adjust('createdAt em falta: usada a data de atualização ou a do backup');
  }
  return { created_at: createdAt, updated_at: updatedAt || createdAt };
};

const reference = (ctx, id, field, targetCollection, targetId, existingIds) => {
  if (isBlank(targetId)) return null;
  if (!existingIds[targetCollection].has(targetId)) {
    ctx.warn(id, `${field} aponta para um documento de ${targetCollection} que não existe no backup ou não foi importado: ficou vazio`);
    return null;
  }
  return firestoreUuid(targetCollection, targetId);
};

const transformPartners = (ctx, documents, { fallbackDate }) => ({
  partners: documents.map(({ id, data }) => ({
    id: firestoreUuid('partners', id),
    name: requiredText(ctx, id, 'name', data.name, { max: 255 }, '(sem nome)'),
    email: toText(ctx, id, 'email', data.email, { max: 255 }),
    phone: phoneText(ctx, id, 'phone', data.phone, { required: false }),
    notes: toText(ctx, id, 'notes', data.notes),
    cars_count: counter(ctx, id, 'totalCars', data.totalCars),
    total_commission: positiveMoney(ctx, id, 'totalCommission', data.totalCommission) || '0.00',
    ...timestamps(ctx, id, data, fallbackDate),
  })),
});
transformPartners.fields = ['name', 'email', 'phone', 'notes', 'totalCars', 'totalCommission', 'createdAt', 'updatedAt'];

const transformClients = (ctx, documents, { fallbackDate }) => ({
  clients: documents.map(({ id, data }) => ({
    id: firestoreUuid('clients', id),
    name: requiredText(ctx, id, 'name', data.name, { max: 255 }, '(sem nome)'),
    email: toText(ctx, id, 'email', data.email, { max: 255 }),
    phone: phoneText(ctx, id, 'phone', data.phone, { required: true }),
    nif: toText(ctx, id, 'nif', data.nif, { max: 20 }),
    address: toText(ctx, id, 'address', data.address, { max: 500 }),
    postal_code: toText(ctx, id, 'postalCode', data.postalCode, { max: 20 }),
    notes: toText(ctx, id, 'notes', data.notes),
    purchases_count: counter(ctx, id, 'carsPurchased', data.carsPurchased),
    ...timestamps(ctx, id, data, fallbackDate),
  })),
});
transformClients.fields = [
  'name', 'email', 'phone', 'nif', 'address', 'postalCode', 'notes', 'carsPurchased', 'createdAt', 'updatedAt',
];

const transformCars = (ctx, documents, { fallbackDate, existingIds }) => {
  const cars = [];
  const carImages = [];
  for (const { id, data } of documents) {
    const preco = positiveMoney(ctx, id, 'preco', data.preco);
    const ano = integer(ctx, id, 'ano', data.ano);
    const km = integer(ctx, id, 'km', data.km);
    if (preco === null || ano === null || km === null) {
      ctx.reject(id, 'preço, ano ou quilómetros em falta ou inválidos');
      continue;
    }
    const carId = firestoreUuid('cars', id);
    const stamps = timestamps(ctx, id, data, fallbackDate);
    cars.push({
      id: carId,
      marca: requiredText(ctx, id, 'marca', data.marca, { max: 100 }, '(sem marca)'),
      modelo: requiredText(ctx, id, 'modelo', data.modelo, { max: 100 }, '(sem modelo)'),
      ano,
      preco,
      km,
      cor: requiredText(ctx, id, 'cor', data.cor, { max: 50 }, ''),
      combustivel: requiredText(ctx, id, 'combustivel', data.combustivel, { max: 50 }, ''),
      transmissao: requiredText(ctx, id, 'transmissao', data.transmissao, { max: 50 }, 'Manual'),
      origem: requiredText(ctx, id, 'origem', data.origem, { max: 100 }, 'Nacional'),
      descricao: toText(ctx, id, 'descricao', data.descricao),
      observacoes: toText(ctx, id, 'observacoes', data.observacoes),
      garantia_meses: counter(ctx, id, 'garantiaMeses', data.garantiaMeses),
      vendido: toBoolean(data.vendido),
      reservado: toBoolean(data.reservado),
      destaque: toBoolean(data.destaque),
      preco_compra: positiveMoney(ctx, id, 'precoCompra', data.precoCompra),
      is_consignacao: toBoolean(data.isConsignacao),
      partner_id: reference(ctx, id, 'partnerId', 'partners', data.partnerId, existingIds),
      commission_value: positiveMoney(ctx, id, 'commissionValue', data.commissionValue),
      data_compra: dateOnly(ctx, id, 'dataCompra', data.dataCompra),
      data_venda: instant(ctx, id, 'dataVenda', data.dataVenda),
      preco_venda: positiveMoney(ctx, id, 'precoVenda', data.precoVenda),
      client_id: reference(ctx, id, 'clienteId', 'clients', data.clienteId, existingIds),
      ...stamps,
    });

    const listOf = (field) => {
      if (Array.isArray(data[field])) return data[field];
      if (!isBlank(data[field])) ctx.warn(id, `${field} não é uma lista e ficou de fora`);
      return [];
    };
    const images = listOf('images');
    const thumbnails = listOf('imageThumbnails');
    if (thumbnails.length > images.length) {
      ctx.warn(id, `há ${thumbnails.length - images.length} miniaturas sem imagem correspondente, que ficaram de fora`);
    }
    images.forEach((url, position) => {
      if (typeof url !== 'string' || url.trim() === '' || url.trim().length > MAX_URL_LENGTH) {
        ctx.warn(id, `a imagem na posição ${position} não é um endereço válido e ficou de fora`);
        return;
      }
      const thumbnail = thumbnails[position];
      carImages.push({
        id: firestoreUuid('cars', `${id}/images/${position}`),
        car_id: carId,
        url: url.trim(),
        thumbnail_url:
          typeof thumbnail === 'string' && thumbnail.trim() !== '' && thumbnail.trim().length <= MAX_URL_LENGTH
            ? thumbnail.trim()
            : null,
        position,
        created_at: stamps.created_at,
      });
    });
  }
  return { cars, car_images: carImages };
};
transformCars.fields = [
  'marca', 'modelo', 'ano', 'preco', 'km', 'cor', 'combustivel', 'transmissao', 'origem', 'descricao',
  'observacoes', 'garantiaMeses', 'vendido', 'reservado', 'destaque', 'precoCompra', 'isConsignacao',
  'partnerId', 'commissionValue', 'dataCompra', 'dataVenda', 'precoVenda', 'clienteId', 'images',
  'imageThumbnails', 'createdAt', 'updatedAt',
];

const transformTransactions = (ctx, documents, { fallbackDate, existingIds }) => {
  const transactions = [];
  for (const { id, data } of documents) {
    if (!TRANSACTION_TYPES.includes(data.tipo)) {
      ctx.reject(id, 'tipo de transação desconhecido ou em falta');
      continue;
    }
    const rawValue = money(ctx, id, 'valor', data.valor);
    if (rawValue === null) {
      ctx.reject(id, 'valor em falta ou inválido');
      continue;
    }
    if (Number(rawValue) < 0) ctx.adjust('valor negativo passou a positivo (o sentido vem do tipo)');
    const stamps = timestamps(ctx, id, data, fallbackDate);
    let date = toDateOnly(data.data);
    if (!date) {
      date = toDateOnly(stamps.created_at);
      ctx.warn(id, 'data em falta ou inválida: usada a data de criação');
    }
    const carId = reference(ctx, id, 'carroId', 'cars', data.carroId, existingIds);
    const categoria = toText(ctx, id, 'categoria', data.categoria, { max: 100 });
    transactions.push({
      id: firestoreUuid('transactions', id),
      tipo: data.tipo,
      valor: Math.abs(Number(rawValue)).toFixed(2),
      descricao: toText(ctx, id, 'descricao', data.descricao, { max: 500 }),
      categoria,
      data: date,
      car_id: carId,
      client_id: reference(ctx, id, 'clienteId', 'clients', data.clienteId, existingIds),
      partner_id: reference(ctx, id, 'partnerId', 'partners', data.partnerId, existingIds),
      system_generated: data.tipo === 'venda' && carId !== null && SALE_CATEGORIES.includes(categoria),
      ...stamps,
    });
  }
  return { transactions };
};
transformTransactions.fields = [
  'tipo', 'valor', 'descricao', 'categoria', 'data', 'carroId', 'clienteId', 'partnerId', 'createdAt', 'updatedAt',
];

const transformLeads = (ctx, documents, { fallbackDate, existingIds }) => ({
  leads: documents.map(({ id, data }) => {
    let status = data.status;
    if (!LEAD_STATUSES.includes(status)) {
      ctx.warn(id, 'estado do lead desconhecido ou em falta: ficou "ativo"');
      status = 'ativo';
    }
    // Os leads criados no back-office antigo não tinham origem.
    let origem = isBlank(data.origem) ? 'backoffice' : data.origem;
    if (!LEAD_ORIGINS.includes(origem)) {
      ctx.warn(id, 'origem do lead desconhecida: ficou "backoffice"');
      origem = 'backoffice';
    }
    return {
      id: firestoreUuid('leads', id),
      nome: requiredText(ctx, id, 'nome', data.nome, { max: 255 }, '(sem nome)'),
      email: toText(ctx, id, 'email', data.email, { max: 255 }),
      telefone: phoneText(ctx, id, 'telefone', data.telefone, { required: true }),
      mensagem: toText(ctx, id, 'mensagem', data.mensagem),
      notas: toText(ctx, id, 'notas', data.notas),
      car_id: reference(ctx, id, 'carroId', 'cars', data.carroId, existingIds),
      carro_marca: toText(ctx, id, 'carroMarca', data.carroMarca, { max: 100 }),
      carro_modelo: toText(ctx, id, 'carroModelo', data.carroModelo, { max: 100 }),
      carro_preco: positiveMoney(ctx, id, 'carroPreco', data.carroPreco),
      follow_up_date: dateOnly(ctx, id, 'followUpDate', data.followUpDate),
      status,
      origem,
      ...timestamps(ctx, id, data, fallbackDate),
    };
  }),
});
transformLeads.fields = [
  'nome', 'email', 'telefone', 'mensagem', 'notas', 'carroId', 'carroMarca', 'carroModelo', 'carroPreco',
  'followUpDate', 'status', 'origem', 'createdAt', 'updatedAt',
];

const transformNotifications = (ctx, documents, { fallbackDate, existingIds }) => ({
  notifications: documents.map(({ id, data }) => ({
    id: firestoreUuid('notifications', id),
    tipo: requiredText(ctx, id, 'tipo', data.tipo, { max: 100 }, 'info'),
    titulo: toText(ctx, id, 'titulo', data.titulo, { max: 255 }),
    mensagem: requiredText(ctx, id, 'mensagem', data.mensagem, {}, ''),
    prioridade: toText(ctx, id, 'prioridade', data.prioridade, { max: 20 }),
    lead_id: reference(ctx, id, 'leadId', 'leads', data.leadId, existingIds),
    read: toBoolean(data.lido),
    created_at: timestamps(ctx, id, data, fallbackDate).created_at,
  })),
});
transformNotifications.fields = ['tipo', 'titulo', 'mensagem', 'prioridade', 'leadId', 'lido', 'createdAt'];

// O id de login do Firebase (authId) não serve no Auth0. userMap diz, por authId ou por email,
// qual é o "sub" da conta no Auth0. Sem essa correspondência o perfil não pode ser importado
// (auth_subject é obrigatório e único) e fica no relatório.
const transformUsers = (ctx, documents, { fallbackDate, userMap }) => {
  const users = [];
  for (const { id, data } of documents) {
    const email = toText(ctx, id, 'email', data.email, { max: 255 });
    const authSubject = userMap[data.authId] || (email && userMap[email.toLowerCase()]) || null;
    if (!authSubject) {
      ctx.reject(id, 'sem correspondência no mapa de utilizadores (authId ou email para o sub do Auth0)');
      continue;
    }
    if (!email) {
      ctx.reject(id, 'utilizador sem email');
      continue;
    }
    if (users.some((user) => user.auth_subject === authSubject)) {
      ctx.reject(id, 'o mapa dá a este utilizador a mesma conta do Auth0 de outro utilizador já importado');
      continue;
    }
    let role = data.role;
    if (role !== 'admin' && role !== 'user') {
      ctx.warn(id, 'role desconhecida ou em falta: ficou "user"');
      role = 'user';
    }
    users.push({
      id: firestoreUuid('users', id),
      auth_subject: authSubject,
      email,
      name: requiredText(ctx, id, 'name', data.name, { max: 255 }, email),
      role,
      active: data.active !== false,
      ...timestamps(ctx, id, data, fallbackDate),
    });
  }
  return { app_users: users };
};
// authId é usado só para procurar no mapa; requiresPasswordChange e photoURL eram do login do
// Firebase e não têm lugar no modelo novo (a password e a conta vivem no Auth0).
transformUsers.fields = ['authId', 'email', 'name', 'role', 'active', 'createdAt', 'updatedAt'];

const COLLECTIONS = {
  partners: transformPartners,
  clients: transformClients,
  cars: transformCars,
  transactions: transformTransactions,
  leads: transformLeads,
  notifications: transformNotifications,
  users: transformUsers,
};

// Ordem de escrita: primeiro as tabelas de que as outras dependem.
const TABLE_ORDER = ['partners', 'clients', 'cars', 'car_images', 'transactions', 'leads', 'notifications', 'app_users'];

const transformBackup = (backup, { userMap = {} } = {}) => {
  if (!backup || backup.formatVersion !== 2 || typeof backup.collections !== 'object') {
    throw new Error('Backup inválido: é preciso o formato 2 gerado por dcbo/scripts/backup.js');
  }
  const report = createReport(backup);
  const fallbackDate = toTimestamp(backup.timestamp) || new Date().toISOString();
  const normalizedUserMap = Object.fromEntries(
    Object.entries(userMap).map(([key, value]) => [key.includes('@') ? key.toLowerCase() : key, value])
  );

  // Ids que foram mesmo importados, por coleção. Preenche-se à medida que cada coleção é
  // transformada (as referidas vêm sempre antes de quem as refere): uma referência a um
  // documento rejeitado tem de ficar vazia, senão a chave estrangeira fazia falhar tudo.
  const existingIds = {};

  const tables = Object.fromEntries(TABLE_ORDER.map((table) => [table, []]));
  for (const [name, transform] of Object.entries(COLLECTIONS)) {
    if (!Array.isArray(backup.collections[name])) {
      report.warnings.push({ collection: name, id: null, message: 'a coleção não vem no backup' });
    }
    const documents = backup.collections[name] || [];
    const ctx = new Context(report, name);
    reportUnmapped(report, name, documents, transform.fields);
    const produced = transform(ctx, documents, { fallbackDate, existingIds, userMap: normalizedUserMap });
    for (const [table, rows] of Object.entries(produced)) tables[table].push(...rows);
    const rejectedIds = new Set(report.rejected.filter((item) => item.collection === name).map((item) => item.id));
    existingIds[name] = new Set(documents.map((document) => document.id).filter((id) => !rejectedIds.has(id)));
    report.collections[name] = { documents: documents.length };
  }
  for (const [name, documents] of Object.entries(backup.collections)) {
    if (!COLLECTIONS[name]) report.unmappedCollections[name] = documents.length;
  }
  for (const [name, entry] of Object.entries(report.collections)) {
    entry.rejected = report.rejected.filter((item) => item.collection === name).length;
  }
  report.tables = Object.fromEntries(TABLE_ORDER.map((table) => [table, tables[table].length]));
  return { tables, report };
};

module.exports = { transformBackup, TABLE_ORDER, toDateOnly, toTimestamp, decodeEntities };
