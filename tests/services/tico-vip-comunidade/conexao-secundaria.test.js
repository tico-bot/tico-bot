'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  createSecondaryDatabaseManager,
  extrairNomeBanco,
  resolverConfiguracaoMongoSecundario,
} = require('../../../src/services/tico-vip-comunidade/conexao-secundaria');

function fakeMongoose() {
  const created = [];
  const mongoose = {
    connection: { name: 'tico_principal' },
    createConnection(uri, options) {
      const connection = {
        readyState: 2,
        uri,
        options,
        asPromise: async () => {
          connection.readyState = 1;
          return connection;
        },
        close: async () => {
          connection.readyState = 0;
        },
      };
      created.push(connection);
      return connection;
    },
  };
  return { mongoose, created };
}

test('extrai nome de banco de URIs MongoDB e rejeita formatos não suportados', () => {
  assert.equal(extrairNomeBanco('mongodb://localhost:27017/tico_secondary'), 'tico_secondary');
  assert.equal(extrairNomeBanco('mongodb+srv://user:pass@example.mongodb.net/tico_secondary?retryWrites=true'), 'tico_secondary');
  assert.equal(extrairNomeBanco('mongodb://localhost:27017/'), null);
  assert.equal(extrairNomeBanco('https://example.com/db'), null);
  assert.equal(extrairNomeBanco('inválida'), null);
});

test('exige URI secundária explícita e um banco diferente do principal', () => {
  assert.throws(
    () => resolverConfiguracaoMongoSecundario({
      env: { MONGO_URI: 'mongodb://localhost:27017/tico_principal' },
      primaryConnection: { name: 'tico_principal' },
    }),
    /TICO_SECONDARY_MONGO_URI/
  );

  assert.throws(
    () => resolverConfiguracaoMongoSecundario({
      env: {
        MONGO_URI: 'mongodb://localhost:27017/tico_principal',
        TICO_SECONDARY_MONGO_URI: 'mongodb://localhost:27017/tico_principal',
      },
      primaryConnection: { name: 'tico_principal' },
    }),
    /diferente do banco atual/
  );

  const config = resolverConfiguracaoMongoSecundario({
    env: {
      MONGO_URI: 'mongodb://localhost:27017/tico_principal',
      TICO_SECONDARY_MONGO_URI: 'mongodb://localhost:27017/tico_secundario',
    },
    primaryConnection: { name: 'tico_principal' },
  });
  assert.equal(config.databaseName, 'tico_secundario');
  assert.equal(config.primaryDatabaseName, 'tico_principal');
});

test('compartilha uma única conexão secundária entre chamadas concorrentes', async () => {
  const { mongoose, created } = fakeMongoose();
  const manager = createSecondaryDatabaseManager({
    mongoose,
    primaryConnection: mongoose.connection,
    env: {
      MONGO_URI: 'mongodb://localhost:27017/tico_principal',
      TICO_SECONDARY_MONGO_URI: 'mongodb://localhost:27017/tico_secundario',
    },
  });

  const [first, second] = await Promise.all([manager.connect(), manager.connect()]);
  assert.equal(first, second);
  assert.equal(created.length, 1);
  assert.equal(first.readyState, 1);
  assert.deepEqual(manager.getStatus(), {
    configured: true,
    connected: true,
    databaseName: 'tico_secundario',
    readyState: 1,
  });

  await manager.close();
  assert.equal(first.readyState, 0);
  assert.equal(manager.getStatus().connected, false);
});

test('falha sem URI secundária sem criar qualquer conexão', async () => {
  const { mongoose, created } = fakeMongoose();
  const manager = createSecondaryDatabaseManager({
    mongoose,
    primaryConnection: mongoose.connection,
    env: { MONGO_URI: 'mongodb://localhost:27017/tico_principal' },
  });
  await assert.rejects(manager.connect(), /TICO_SECONDARY_MONGO_URI/);
  assert.equal(created.length, 0);
});
