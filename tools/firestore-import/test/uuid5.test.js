'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { FIRESTORE_NAMESPACE, uuidV5, firestoreUuid } = require('../src/uuid5');

test('uuidV5 dá os valores de referência do RFC 4122', () => {
  const DNS = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
  const URL = '6ba7b811-9dad-11d1-80b4-00c04fd430c8';
  assert.equal(uuidV5('www.example.com', DNS), '2ed6657d-e927-568b-95e1-2665a8aea6a2');
  assert.equal(uuidV5('http://www.example.com', URL), '2d32a3f1-fac2-52a6-ac52-fe9e87e628ea');
});

const VECTORS = {
  AbCdEfGhIjKlMnOpQrSt: '7e6606a6-3963-5994-a67b-a177be7e0dab',
  '0123456789abcdefghij': '76aeea37-5898-56d7-a799-e4acfb0da40b',
  zZ9yY8xX7wW6vV5uU4tT: 'a87be524-64c5-5038-a1bb-90182776ecc5',
};

// Estes três vetores estão copiados em dc/src/utils/__tests__/legacyCarId.test.js. Se um dos lados mudar,
// os links antigos dos carros deixam de chegar ao carro certo.
test('o namespace e os UUID dos carros são os mesmos que o site calcula', () => {
  assert.equal(FIRESTORE_NAMESPACE, '3f2993df-f75d-4b4b-862d-c5bc0156da53');
  assert.equal(firestoreUuid('cars', 'AbCdEfGhIjKlMnOpQrSt'), VECTORS.AbCdEfGhIjKlMnOpQrSt);
  assert.equal(firestoreUuid('cars', '0123456789abcdefghij'), VECTORS['0123456789abcdefghij']);
  assert.equal(firestoreUuid('cars', 'zZ9yY8xX7wW6vV5uU4tT'), VECTORS.zZ9yY8xX7wW6vV5uU4tT);
});

test('o mesmo id em coleções diferentes dá UUID diferentes e a conta é determinística', () => {
  assert.notEqual(firestoreUuid('cars', 'x'), firestoreUuid('clients', 'x'));
  assert.equal(firestoreUuid('cars', 'x'), firestoreUuid('cars', 'x'));
  assert.match(firestoreUuid('cars', 'x'), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
