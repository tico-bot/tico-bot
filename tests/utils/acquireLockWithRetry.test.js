'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { acquireLockWithRetry } = require('../../src/utils/acquireLockWithRetry');

test('continua tentando além de seis tentativas até obter o lock', async () => {
  let attempts = 0;
  let waits = 0;

  const acquired = await acquireLockWithRetry({
    acquireLock: async () => ++attempts >= 8,
    wait: async () => { waits++; },
    log: () => {},
    logError: () => {},
  });

  assert.equal(acquired, true);
  assert.equal(attempts, 8);
  assert.equal(waits, 7);
});

test('continua tentando após erro temporário ao consultar o lock', async () => {
  let attempts = 0;
  let errors = 0;

  const acquired = await acquireLockWithRetry({
    acquireLock: async () => {
      attempts++;
      if (attempts === 1) throw new Error('Mongo temporariamente indisponível');
      return true;
    },
    wait: async () => {},
    log: () => {},
    logError: () => { errors++; },
  });

  assert.equal(acquired, true);
  assert.equal(attempts, 2);
  assert.equal(errors, 1);
});

test('identifica a instância e o heartbeat que mantêm o lock ocupado', async () => {
  let attempts = 0;
  const messages = [];

  const acquired = await acquireLockWithRetry({
    acquireLock: async () => ++attempts >= 2,
    getLockInfo: async () => ({
      hostname: 'render-instance-test',
      heartbeatAt: new Date(Date.now() - 12_000),
    }),
    wait: async () => {},
    log: message => messages.push(message),
    logError: () => {},
  });

  assert.equal(acquired, true);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /render-instance-test/);
  assert.match(messages[0], /último heartbeat há 12s/);
});

test('continua aguardando mesmo quando a consulta de diagnóstico falha', async () => {
  let attempts = 0;
  let errors = 0;

  const acquired = await acquireLockWithRetry({
    acquireLock: async () => ++attempts >= 2,
    getLockInfo: async () => { throw new Error('Mongo diagnóstico indisponível'); },
    wait: async () => {},
    log: () => {},
    logError: () => { errors++; },
  });

  assert.equal(acquired, true);
  assert.equal(attempts, 2);
  assert.equal(errors, 1);
});

test('quota bloqueada aguarda um minuto sem simular disputa por lock', async () => {
  let attempts = 0;
  const waits = [], errors = [], messages = [];
  assert.equal(await acquireLockWithRetry({
    acquireLock: async () => { if (++attempts === 1) throw new Error('you are over your space quota'); return true; },
    getLockInfo: async () => { throw new Error('não deveria consultar lock'); },
    wait: async ms => waits.push(ms),
    log: (...args) => messages.push(args),
    logError: (...args) => errors.push(args.join(' ')),
  }), true);
  assert.deepEqual(waits, [60000]);
  assert.equal(messages.length, 0);
  assert.match(errors[0], /MongoDB sem espaço/);
});
