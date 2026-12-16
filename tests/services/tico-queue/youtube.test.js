'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createYoutubeRequestQueue } = require('../../../src/services/tico-queue');

test('serializa downloads e mantém intervalo mínimo após cada tarefa', async () => {
  let clock = 0;
  const waits = [];
  const queue = createYoutubeRequestQueue({
    minIntervalMs: 8000,
    now: () => clock,
    sleep: async ms => { waits.push(ms); clock += ms; },
  });

  const task = duration => queue(async () => {
    const startedAt = clock;
    clock += duration;
    return { ok: true, startedAt };
  });

  const [first, second] = await Promise.all([task(1000), task(500)]);
  assert.equal(first.startedAt, 0);
  assert.equal(second.startedAt, 9000);
  assert.deepEqual(waits, [8000]);
});

test('aplica cooldown de 60 segundos após HTTP 429', async () => {
  let clock = 0;
  const waits = [];
  const queue = createYoutubeRequestQueue({
    minIntervalMs: 8000,
    rateLimitCooldownMs: 60000,
    now: () => clock,
    sleep: async ms => { waits.push(ms); clock += ms; },
  });

  await queue(async () => ({ ok: false, stderr: 'WARNING: HTTP Error 429: Too Many Requests' }));
  const next = await queue(async () => ({ ok: true, startedAt: clock }));

  assert.equal(next.startedAt, 60000);
  assert.deepEqual(waits, [60000]);
});

test('uma tarefa rejeitada não interrompe as próximas da fila', async () => {
  let clock = 0;
  const queue = createYoutubeRequestQueue({
    minIntervalMs: 0,
    now: () => clock,
    sleep: async ms => { clock += ms; },
  });

  await assert.rejects(queue(async () => { throw new Error('falha de teste'); }), /falha de teste/);
  const result = await queue(async () => ({ ok: true }));
  assert.equal(result.ok, true);
});

test('pedidos VIP passam à frente dos pedidos Básicos que ainda aguardam', async () => {
  const queue = createYoutubeRequestQueue({
    minIntervalMs: 0,
    now: () => 0,
    sleep: async () => {},
  });
  const order = [];
  let releaseFirst;
  let markFirstStarted;
  const firstStarted = new Promise(resolve => { markFirstStarted = resolve; });
  const first = queue(async () => {
    order.push('em andamento');
    markFirstStarted();
    await new Promise(resolve => { releaseFirst = resolve; });
    return { ok: true };
  });

  await firstStarted;
  const basic = queue(async () => {
    order.push('Básico');
    return { ok: true };
  });
  const vip = queue(async () => {
    order.push('VIP');
    return { ok: true };
  }, { priority: 'vip' });

  releaseFirst();
  await Promise.all([first, basic, vip]);
  assert.deepEqual(order, ['em andamento', 'VIP', 'Básico']);
});

test('a prioridade VIP não impede indefinidamente a passagem dos pedidos Básicos', async () => {
  const queue = createYoutubeRequestQueue({
    minIntervalMs: 0,
    now: () => 0,
    sleep: async () => {},
  });
  const order = [];
  let releaseFirst;
  let markFirstStarted;
  const firstStarted = new Promise(resolve => { markFirstStarted = resolve; });
  const first = queue(async () => {
    order.push('em andamento');
    markFirstStarted();
    await new Promise(resolve => { releaseFirst = resolve; });
    return { ok: true };
  });
  await firstStarted;

  const basic = queue(async () => { order.push('Básico'); return { ok: true }; });
  const vipTasks = Array.from({ length: 4 }, (_, index) => queue(async () => {
    order.push('VIP ' + (index + 1));
    return { ok: true };
  }, { priority: 'vip' }));

  releaseFirst();
  await Promise.all([first, basic, ...vipTasks]);
  assert.equal(order.indexOf('Básico') < order.indexOf('VIP 4'), true);
});

test('um VIP que chega durante o cooldown passa à frente do Básico ainda não iniciado', async () => {
  let clock = 0;
  let releaseWait;
  let announceWait;
  const waiting = new Promise(resolve => { announceWait = resolve; });
  let blockedFirstWait = false;
  const queue = createYoutubeRequestQueue({
    minIntervalMs: 8000,
    now: () => clock,
    sleep: async ms => {
      if (!blockedFirstWait) {
        blockedFirstWait = true;
        announceWait();
        await new Promise(resolve => { releaseWait = resolve; });
      }
      clock += ms;
    },
  });
  const order = [];

  await queue(async () => {
    order.push('primeiro');
    return { ok: true };
  });

  const basic = queue(async () => {
    order.push('Básico');
    return { ok: true };
  });
  await waiting;

  const vip = queue(async () => {
    order.push('VIP');
    return { ok: true };
  }, { priority: 'vip' });

  releaseWait();
  await Promise.all([basic, vip]);
  assert.deepEqual(order, ['primeiro', 'VIP', 'Básico']);
});

test('fachada antiga mantém a mesma função pública do Tico Queue', () => {
  const legacy = require('../../../src/handlers/utilidade/youtube-request-queue');
  assert.equal(legacy.createYoutubeRequestQueue, createYoutubeRequestQueue);
});
