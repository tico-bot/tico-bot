'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createGroupConfigCache } = require('../../../src/services/tico-router/group-config-cache');

test('deduplica consultas e reutiliza a configuração do grupo dentro do TTL', async () => {
  let calls = 0;
  const cache = createGroupConfigCache({
    loadGroupConfig: async jid => {
      calls += 1;
      return { idGrupo: jid, botAtivo: true };
    },
    ttlMs: 60_000,
  });

  const [first, second] = await Promise.all([
    cache.getCachedGrupoConfig('grupo-a'),
    cache.getCachedGrupoConfig('grupo-a'),
  ]);

  assert.deepEqual(first, { idGrupo: 'grupo-a', botAtivo: true });
  assert.equal(second, first);
  assert.equal(calls, 1);
  await cache.getCachedGrupoConfig('grupo-a');
  assert.equal(calls, 1);
});

test('invalida uma chave ou todo o cache de grupos', async () => {
  const calls = new Map();
  const cache = createGroupConfigCache({
    loadGroupConfig: async jid => {
      calls.set(jid, (calls.get(jid) || 0) + 1);
      return { idGrupo: jid };
    },
  });

  await cache.getCachedGrupoConfig('grupo-a');
  await cache.getCachedGrupoConfig('grupo-b');
  cache.invalidateGrupoConfigCache('grupo-a');
  await cache.getCachedGrupoConfig('grupo-a');
  assert.equal(calls.get('grupo-a'), 2);
  assert.equal(calls.get('grupo-b'), 1);

  cache.invalidateGrupoConfigCache();
  await cache.getCachedGrupoConfig('grupo-b');
  assert.equal(calls.get('grupo-b'), 2);
});
