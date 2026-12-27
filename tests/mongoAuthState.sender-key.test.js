'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const authStatePath = require.resolve('../src/mongoAuthState');
let authState = require(authStatePath);
const { acquireLock, releaseLock, OWNER_ID } = require('../src/utils/instanceLock');

const AuthData = mongoose.models.AuthData;
const InstanceLock = mongoose.models.InstanceLock;

function replaceMethods(model, replacements) {
  const originals = {};
  for (const [name, implementation] of Object.entries(replacements)) {
    originals[name] = model[name];
    model[name] = implementation;
  }
  return () => {
    for (const [name, original] of Object.entries(originals)) model[name] = original;
  };
}

function createAuthDataDouble(records) {
  return {
    findById: id => ({
      lean: async () => records.has(id) ? { _id: id, data: records.get(id) } : null,
    }),
    countDocuments: async filter => {
      const regex = filter?._id?.$regex;
      const excluded = filter?._id?.$not;
      return [...records.keys()].filter(id => {
        if (regex instanceof RegExp) return regex.test(id);
        if (excluded instanceof RegExp) return !excluded.test(id);
        return false;
      }).length;
    },
    findByIdAndUpdate: async (id, update) => {
      records.set(id, update.data);
      return { _id: id };
    },
    bulkWrite: async operations => {
      for (const operation of operations) {
        if (operation.updateOne) {
          const id = operation.updateOne.filter._id;
          records.set(id, operation.updateOne.update.$set.data);
        }
        if (operation.deleteOne) records.delete(operation.deleteOne.filter._id);
      }
      return { acknowledged: true };
    },
    find: filter => ({
      select() { return this; },
      lean() { return this; },
      cursor() {
        const lower = filter._id.$gte;
        const upper = filter._id.$lt;
        const ids = [...records.keys()].filter(id => id >= lower && id < upper).sort();
        return {
          async *[Symbol.asyncIterator]() {
            for (const id of ids) yield { _id: id };
          },
          close: async () => {},
        };
      },
    }),
    deleteMany: async filter => {
      const regex = filter?._id?.$regex;
      const excluded = filter?._id?.$not;
      const ids = [...records.keys()].filter(id => {
        if (regex instanceof RegExp) return regex.test(id);
        if (excluded instanceof RegExp) return !excluded.test(id);
        return false;
      });
      for (const id of ids) records.delete(id);
      return { deletedCount: ids.length };
    },
  };
}

test('persiste e recupera SenderKeyRecord após reinício sem misturar Tico e Sentinela', async () => {
  const records = new Map();
  const mainNamespace = 'tico-main-sender-test:';
  const sentinelaNamespace = 'tico-sentinela:';
  const keyId = 'grupo@g.us::5511999999999:3@s.whatsapp.net';
  const mainSenderKey = Buffer.from([0, 1, 2, 3, 254, 255]);
  const sentinelaSenderKey = Buffer.from([9, 8, 7, 6, 5, 4]);

  const restoreAuthData = replaceMethods(AuthData, createAuthDataDouble(records));
  const restoreLock = replaceMethods(InstanceLock, {
    findOneAndUpdate: async () => ({ _id: 'bot-instance-lock', ownerId: OWNER_ID }),
    updateOne: async () => ({ matchedCount: 1 }),
    deleteOne: async () => ({ deletedCount: 1 }),
  });
  let ownsLock = false;

  try {
    ownsLock = await acquireLock();
    assert.equal(ownsLock, true, 'o teste precisa adquirir o lock local simulado');

    const mainAuth = await authState.useMongoAuthState({ namespace: mainNamespace });
    const sentinelaAuth = await authState.useMongoAuthState({ namespace: sentinelaNamespace });

    await mainAuth.state.keys.set({ 'sender-key': { [keyId]: mainSenderKey } });
    await sentinelaAuth.state.keys.set({ 'sender-key': { [keyId]: sentinelaSenderKey } });

    const collectIds = async keyStore => {
      const ids = [];
      for await (const id of keyStore.listIds('sender-key')) ids.push(id);
      return ids;
    };
    assert.deepEqual(await collectIds(mainAuth.state.keys), [keyId]);
    assert.deepEqual(await collectIds(sentinelaAuth.state.keys), [keyId]);

    // Recarregar o módulo simula um processo novo: o cache em memória das chaves desaparece,
    // enquanto os documentos persistidos continuam disponíveis no armazenamento simulado.
    delete require.cache[authStatePath];
    authState = require(authStatePath);
    const restartedMain = await authState.useMongoAuthState({ namespace: mainNamespace });
    const restartedSentinela = await authState.useMongoAuthState({ namespace: sentinelaNamespace });

    const mainRestored = await restartedMain.state.keys.get('sender-key', [keyId]);
    const sentinelaRestored = await restartedSentinela.state.keys.get('sender-key', [keyId]);
    assert.ok(Buffer.isBuffer(mainRestored[keyId]));
    assert.ok(Buffer.isBuffer(sentinelaRestored[keyId]));
    assert.deepEqual(mainRestored[keyId], mainSenderKey);
    assert.deepEqual(sentinelaRestored[keyId], sentinelaSenderKey);
    assert.deepEqual(await collectIds(restartedMain.state.keys), [keyId]);
    assert.deepEqual(await collectIds(restartedSentinela.state.keys), [keyId]);
  } finally {
    try {
      await authState.clearMongoAuthState({ namespace: mainNamespace });
      await authState.clearMongoAuthState({ namespace: sentinelaNamespace });
    } finally {
      if (ownsLock) await releaseLock();
      restoreLock();
      restoreAuthData();
      delete require.cache[authStatePath];
      authState = require(authStatePath);
    }
  }
});
