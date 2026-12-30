'use strict';

const crypto = require('node:crypto');

// Namespace fixo dos ids importados do Firestore. NUNCA mudar: o site (dc) usa o mesmo valor
// para converter os links antigos dos carros (dc/src/utils/legacyCarId.js) e os dois lados têm
// de dar exatamente o mesmo UUID. Os vetores de teste estão em test/uuid5.test.js.
const FIRESTORE_NAMESPACE = '3f2993df-f75d-4b4b-862d-c5bc0156da53';

const uuidToBytes = (uuid) => Buffer.from(uuid.replace(/-/g, ''), 'hex');

// UUID v5 (RFC 4122, secção 4.3): SHA-1 de namespace + nome.
const uuidV5 = (name, namespace) => {
  const hash = crypto
    .createHash('sha1')
    .update(uuidToBytes(namespace))
    .update(Buffer.from(name, 'utf8'))
    .digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

// O UUID de um documento do Firestore: o nome é "<coleção>/<id do documento>", para que dois
// documentos de coleções diferentes nunca partilhem o UUID.
const firestoreUuid = (collection, firestoreId) =>
  uuidV5(`${collection}/${firestoreId}`, FIRESTORE_NAMESPACE);

module.exports = { FIRESTORE_NAMESPACE, uuidV5, firestoreUuid };
