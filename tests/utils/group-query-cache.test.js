'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  installGroupQueryCache,
  invalidateGroupQueryCache,
  getGroupQueryCacheState,
} = require('../../src/utils/group-query-cache');

test('caches a successful group list until its TTL expires', async () => {
  let now = 1_000;
  let calls = 0;
  const groups = { '120363000000000001@g.us': { id: '120363000000000001@g.us' } };
  const sock = {
    async groupFetchAllParticipating() {
      calls += 1;
      return groups;
    },
  };

  installGroupQueryCache(sock, { now: () => now, cacheTtlMs: 1_000 });
  assert.equal(await sock.groupFetchAllParticipating(), groups);
  assert.equal(await sock.groupFetchAllParticipating(), groups);
  assert.equal(calls, 1);

  now += 1_001;
  assert.equal(await sock.groupFetchAllParticipating(), groups);
  assert.equal(calls, 2);
});

test('shares one in-flight group-list request between simultaneous callers', async () => {
  let calls = 0;
  let resolveRequest;
  const groups = { group: true };
  const sock = {
    groupFetchAllParticipating() {
      calls += 1;
      return new Promise(resolve => { resolveRequest = resolve; });
    },
  };

  installGroupQueryCache(sock);
  const first = sock.groupFetchAllParticipating();
  const second = sock.groupFetchAllParticipating();
  await Promise.resolve();
  resolveRequest(groups);

  assert.deepEqual(await Promise.all([first, second]), [groups, groups]);
  assert.equal(calls, 1);
});

test('serves a recent stale group list and enters cooldown after rate-overlimit', async () => {
  let now = 5_000;
  let calls = 0;
  const groups = { group: true };
  const sock = {
    async groupFetchAllParticipating() {
      calls += 1;
      if (calls === 1) return groups;
      throw new Error('rate-overlimit');
    },
  };

  installGroupQueryCache(sock, {
    now: () => now,
    cacheTtlMs: 100,
    staleTtlMs: 5_000,
    baseCooldownMs: 500,
    maxCooldownMs: 2_000,
    onRateLimit() {},
  });

  assert.equal(await sock.groupFetchAllParticipating(), groups);
  now += 101;
  assert.equal(await sock.groupFetchAllParticipating(), groups);
  assert.equal(calls, 2);

  now += 100;
  assert.equal(await sock.groupFetchAllParticipating(), groups);
  assert.equal(calls, 2);
  assert.equal(getGroupQueryCacheState(sock).failures, 1);
});

test('rejects calls during cooldown when no usable cached list exists', async () => {
  let now = 100;
  let calls = 0;
  const sock = {
    async groupFetchAllParticipating() {
      calls += 1;
      throw new Error('rate-overlimit');
    },
  };

  installGroupQueryCache(sock, {
    now: () => now,
    baseCooldownMs: 1_000,
    onRateLimit() {},
  });

  await assert.rejects(sock.groupFetchAllParticipating(), /rate-overlimit/);
  await assert.rejects(sock.groupFetchAllParticipating(), error => {
    assert.equal(error.code, 'WHATSAPP_RATE_LIMIT_COOLDOWN');
    assert.ok(error.retryAfterMs > 0);
    return true;
  });
  assert.equal(calls, 1);
});

test('invalidating the cache forces the next call to refresh', async () => {
  let calls = 0;
  const sock = {
    async groupFetchAllParticipating() {
      calls += 1;
      return { revision: calls };
    },
  };

  installGroupQueryCache(sock);
  assert.deepEqual(await sock.groupFetchAllParticipating(), { revision: 1 });
  assert.equal(invalidateGroupQueryCache(sock), true);
  assert.deepEqual(await sock.groupFetchAllParticipating(), { revision: 2 });
  assert.equal(calls, 2);
});

test('forced refresh invalidates cached groups while preserving the rate-limit cooldown', async () => {
  let now = 100;
  let calls = 0;
  const groups = { group: true };
  const sock = {
    async groupFetchAllParticipating() {
      calls += 1;
      return groups;
    },
  };

  installGroupQueryCache(sock, { now: () => now, cacheTtlMs: 60_000 });
  await sock.groupFetchAllParticipating();
  assert.equal(invalidateGroupQueryCache(sock, { preserveCooldown: true }), true);
  await sock.groupFetchAllParticipating();
  assert.equal(calls, 2);
});

test('forced refresh does not bypass an active WhatsApp rate-limit cooldown', async () => {
  let now = 100;
  let calls = 0;
  const sock = {
    async groupFetchAllParticipating() {
      calls += 1;
      throw new Error('rate-overlimit');
    },
  };

  installGroupQueryCache(sock, {
    now: () => now,
    baseCooldownMs: 1_000,
    maxCooldownMs: 1_000,
    onRateLimit() {},
  });

  await assert.rejects(sock.groupFetchAllParticipating(), /rate-overlimit/);
  const cooldownBefore = getGroupQueryCacheState(sock).blockedUntil;
  invalidateGroupQueryCache(sock, { preserveCooldown: true });
  assert.equal(getGroupQueryCacheState(sock).blockedUntil, cooldownBefore);
  await assert.rejects(sock.groupFetchAllParticipating(), error => {
    assert.equal(error.code, 'WHATSAPP_RATE_LIMIT_COOLDOWN');
    return true;
  });
  assert.equal(calls, 1);
});

test('installs the shared cache on the socket decorator used by Tico', async () => {
  let calls = 0;
  const target = {
    async groupFetchAllParticipating() {
      calls += 1;
      return { group: true };
    },
  };
  const sock = new Proxy(target, {
    get(object, property) {
      const value = Reflect.get(object, property, object);
      return typeof value === 'function' ? value.bind(object) : value;
    },
  });

  installGroupQueryCache(sock);
  await sock.groupFetchAllParticipating();
  await sock.groupFetchAllParticipating();
  assert.equal(calls, 1);
});
