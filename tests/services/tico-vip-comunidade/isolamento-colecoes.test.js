'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const mongoose = require('mongoose');

const {
  aplicarIsolamentoColecoes,
} = require('../../../src/services/tico-vip-comunidade/isolamento-colecoes');

test('não altera coleções do número principal', () => {
  const isolatedMongoose = new mongoose.Mongoose();
  const result = aplicarIsolamentoColecoes({
    mongoose: isolatedMongoose,
    role: 'primary',
  });
  const Model = isolatedMongoose.model('PrimaryRecord', new isolatedMongoose.Schema({ value: String }));

  assert.equal(result.enabled, false);
  assert.equal(Model.collection.collectionName, isolatedMongoose.pluralize()('PrimaryRecord'));
});

test('aplica prefixo às coleções explícitas e implícitas da instância secundária', () => {
  const isolatedMongoose = new mongoose.Mongoose();
  const result = aplicarIsolamentoColecoes({
    mongoose: isolatedMongoose,
    role: 'secondary',
    instanceId: 'community-001',
  });

  const Explicit = isolatedMongoose.model(
    'GroupConfig',
    new isolatedMongoose.Schema({ groupId: String }, { collection: 'groupconfigs' }),
  );
  const Implicit = isolatedMongoose.model(
    'UserProfile',
    new isolatedMongoose.Schema({ jid: String }),
  );

  assert.equal(result.enabled, true);
  assert.equal(result.prefix, 'community-001__');
  assert.equal(Explicit.collection.collectionName, 'community-001__groupconfigs');
  assert.equal(
    Implicit.collection.collectionName,
    'community-001__' + isolatedMongoose.pluralize()('UserProfile'),
  );
});

test('duas instâncias secundárias usam prefixos de coleção independentes', () => {
  const instanceA = new mongoose.Mongoose();
  const instanceB = new mongoose.Mongoose();

  aplicarIsolamentoColecoes({ mongoose: instanceA, role: 'secondary', instanceId: 'community-001' });
  aplicarIsolamentoColecoes({ mongoose: instanceB, role: 'secondary', instanceId: 'community-002' });

  const ModelA = instanceA.model('Wallet', new instanceA.Schema({ groupId: String }, { collection: 'wallets' }));
  const ModelB = instanceB.model('Wallet', new instanceB.Schema({ groupId: String }, { collection: 'wallets' }));

  assert.equal(ModelA.collection.collectionName, 'community-001__wallets');
  assert.equal(ModelB.collection.collectionName, 'community-002__wallets');
});

test('recusa configuração tardia depois que modelos já foram registrados', () => {
  const isolatedMongoose = new mongoose.Mongoose();
  isolatedMongoose.model('AlreadyLoaded', new isolatedMongoose.Schema({ value: String }));

  assert.throws(
    () => aplicarIsolamentoColecoes({
      mongoose: isolatedMongoose,
      role: 'secondary',
      instanceId: 'community-001',
    }),
    /antes do registro dos modelos/,
  );
});
