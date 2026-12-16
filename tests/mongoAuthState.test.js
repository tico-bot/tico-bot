'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BufferJSON } = require('@whiskeysockets/baileys');
const {
  _parseAuthData,
  _assertAuthStateConsistency,
} = require('../src/mongoAuthState');

test('restaura buffers do formato JSON do Baileys', () => {
  const expected = Buffer.from([1, 2, 3, 255]);
  const json = JSON.stringify({ key: expected }, BufferJSON.replacer);
  const result = _parseAuthData('session-test', json);

  assert.ok(Buffer.isBuffer(result.key));
  assert.deepEqual(result.key, expected);
});

test('não transforma um registo de autenticação corrompido em chave vazia', () => {
  assert.throws(
    () => _parseAuthData('creds', '{json-inválido'),
    /Registo de autenticação inválido no MongoDB: creds/
  );
});

test('só inicializa uma identidade nova quando a colecção de autenticação está vazia', () => {
  assert.equal(_assertAuthStateConsistency(null, 0), false);
  assert.equal(_assertAuthStateConsistency({ registered: true }, 17), true);
  assert.throws(
    () => _assertAuthStateConsistency(null, 3),
    /Estado de autenticação incompleto/
  );
});
