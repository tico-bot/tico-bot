'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BufferJSON } = require('@whiskeysockets/baileys');
const {
  _parseAuthData,
  _assertAuthStateConsistency,
  _resolveAuthNamespace,
  _getAuthStorageId,
} = require('../src/mongoAuthState');

test('mantém as chaves antigas no número principal e separa autenticação por instância secundária', () => {
  assert.equal(_resolveAuthNamespace({}), '');
  assert.equal(_resolveAuthNamespace({ TICO_INSTANCE_ROLE: 'secondary', TICO_INSTANCE_ID: 'community-001' }), 'community-001:');
  assert.equal(_getAuthStorageId('creds'), 'creds');
  assert.equal(_getAuthStorageId('creds', 'community-001'), 'community-001:creds');
  assert.equal(_getAuthStorageId('session-user.1', 'community-002'), 'community-002:session-user.1');
});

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
