'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTicoScheduler } = require('../../src/services/tico-scheduler');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('regista uma tarefa e impede nomes duplicados activos', async () => {
  const scheduler = createTicoScheduler();
  let runs = 0;

  assert.equal(scheduler.scheduleInterval('sync', () => { runs += 1; }, 10, { initialDelayMs: 1 }), true);
  assert.equal(scheduler.scheduleInterval('sync', () => { runs += 100; }, 10), false);
  assert.equal(scheduler.getStatus().length, 1);

  await wait(28);
  scheduler.stopAll();
  assert.ok(runs >= 2);
  assert.equal(scheduler.getStatus().length, 0);
});

test('respeita o atraso inicial antes de iniciar o intervalo', async () => {
  const scheduler = createTicoScheduler();
  let runs = 0;

  scheduler.scheduleInterval('delayed', () => { runs += 1; }, 50, { initialDelayMs: 35 });
  await wait(18);
  assert.equal(runs, 0);
  await wait(30);
  assert.ok(runs >= 1);
  scheduler.stopAll();
});

test('não sobrepõe execuções assíncronas por padrão', async () => {
  const scheduler = createTicoScheduler();
  let runs = 0;
  let release;
  scheduler.scheduleInterval('slow', async () => {
    runs += 1;
    await new Promise(resolve => { release = resolve; });
  }, 8, { initialDelayMs: 1 });

  await wait(28);
  assert.equal(runs, 1);
  release();
  await wait(4);
  scheduler.stopAll();
});

test('encaminha erros ao callback e continua o ciclo', async () => {
  const scheduler = createTicoScheduler();
  let runs = 0;
  const errors = [];

  scheduler.scheduleInterval('failing', () => {
    runs += 1;
    if (runs === 1) throw new Error('falha simulada');
  }, 12, {
    initialDelayMs: 1,
    onError: (error, name) => errors.push({ message: error.message, name }),
  });

  await wait(35);
  scheduler.stopAll();
  assert.ok(runs >= 2);
  assert.deepEqual(errors, [{ message: 'falha simulada', name: 'failing' }]);
});

test('mantém a cadência recorrente ancorada no registo mesmo com primeira execução antecipada', async () => {
  let delayed = null;
  let recurring = null;
  let runs = 0;
  const scheduler = createTicoScheduler({
    setTimeout(fn, ms) { delayed = { fn, ms }; return delayed; },
    clearTimeout(timer) { if (delayed === timer) delayed = null; },
    setInterval(fn, ms) { recurring = { fn, ms }; return recurring; },
    clearInterval(timer) { if (recurring === timer) recurring = null; },
  });

  scheduler.scheduleInterval('group-sync', () => { runs += 1; }, 15 * 60 * 1000, {
    initialDelayMs: 10_000,
  });

  assert.equal(delayed.ms, 10_000);
  assert.equal(recurring.ms, 15 * 60 * 1000);
  delayed.fn();
  assert.equal(runs, 1);
  await Promise.resolve();
  recurring.fn();
  assert.equal(runs, 2);
  scheduler.stopAll();
  assert.equal(recurring, null);
});

test('parar antes do atraso inicial cancela a primeira execução', async () => {
  const scheduler = createTicoScheduler();
  let runs = 0;
  scheduler.scheduleInterval('delayed-start', () => { runs += 1; }, 50, { initialDelayMs: 40 });
  assert.equal(scheduler.stop('delayed-start'), true);
  await wait(55);
  assert.equal(runs, 0);
});

test('stop e stopAll cancelam ciclos e são idempotentes', async () => {
  const scheduler = createTicoScheduler();
  let runs = 0;
  scheduler.scheduleInterval('one', () => { runs += 1; }, 10, { initialDelayMs: 1 });
  scheduler.scheduleInterval('two', () => { runs += 1; }, 10, { initialDelayMs: 1 });

  await wait(15);
  assert.equal(scheduler.stop('one'), true);
  assert.equal(scheduler.stop('one'), false);
  assert.equal(scheduler.stopAll(), 1);
  const stoppedAt = runs;
  await wait(25);
  assert.equal(runs, stoppedAt);
});
