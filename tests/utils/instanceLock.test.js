'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const {
  acquireLock,
  startHeartbeat,
  releaseLock,
  assertLockOwnership,
  isOwner,
  OWNER_ID,
  LOCK_ID,
  getInstanceLockId,
} = require('../../src/utils/instanceLock');

const InstanceLock = mongoose.models.InstanceLock;

function substituirMetodos(stubs) {
  const originais = {};
  for (const [nome, fn] of Object.entries(stubs)) {
    originais[nome] = InstanceLock[nome];
    InstanceLock[nome] = fn;
  }
  return () => {
    for (const [nome, fn] of Object.entries(originais)) InstanceLock[nome] = fn;
  };
}

test('mantém o lock legado principal e gera locks independentes por instância secundária', () => {
  assert.equal(LOCK_ID, 'bot-instance-lock');
  assert.equal(getInstanceLockId({}), 'bot-instance-lock');
  assert.equal(getInstanceLockId({ TICO_INSTANCE_ROLE: 'secondary', TICO_INSTANCE_ID: 'community-001' }), 'bot-instance-lock:community-001');
  assert.notEqual(
    getInstanceLockId({ TICO_INSTANCE_ROLE: 'secondary', TICO_INSTANCE_ID: 'community-001' }),
    getInstanceLockId({ TICO_INSTANCE_ROLE: 'secondary', TICO_INSTANCE_ID: 'community-002' })
  );
});

test('confirma e renova o lock antes de autorizar acesso ao estado', async () => {
  const restore = substituirMetodos({
    findOneAndUpdate: async () => ({ _id: 'bot-instance-lock', ownerId: OWNER_ID }),
    updateOne: async () => ({ matchedCount: 1 }),
    deleteOne: async () => ({ deletedCount: 1 }),
  });

  try {
    assert.equal(await acquireLock(), true);
    assert.equal(await assertLockOwnership(), true);
    assert.equal(isOwner(), true);
  } finally {
    await releaseLock();
    restore();
  }
});

test('quando outra instância assume o lock, bloqueia o acesso e chama onLost', async () => {
  const restore = substituirMetodos({
    findOneAndUpdate: async () => ({ _id: 'bot-instance-lock', ownerId: OWNER_ID }),
    updateOne: async () => ({ matchedCount: 0 }),
    deleteOne: async () => ({ deletedCount: 0 }),
  });
  let motivoPerda = null;

  try {
    assert.equal(await acquireLock(), true);
    startHeartbeat(motivo => { motivoPerda = motivo; });

    await assert.rejects(
      assertLockOwnership(),
      /lock do WhatsApp foi perdido/
    );

    assert.equal(isOwner(), false);
    assert.match(motivoPerda, /outra instância/);
  } finally {
    await releaseLock();
    restore();
  }
});

test('aquisição do lock diferencia chave duplicada e quota de armazenamento', async () => {
  const duplicate = Object.assign(new Error('duplicate key'), { code: 11000 });
  const quota = new Error('you are over your space quota');
  let error = duplicate;
  const restore = substituirMetodos({ findOneAndUpdate: async () => null, create: async () => { throw error; } });
  try {
    assert.equal(await acquireLock(), false);
    error = quota;
    await assert.rejects(acquireLock(), /space quota/);
    assert.equal(isOwner(), false);
  } finally { restore(); }
});
