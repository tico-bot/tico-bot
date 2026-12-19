'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { getDefaultManager } = require('../../../src/services/tico-vip-comunidade/mensagens-programadas-runtime');

function withEnvironment(values, callback) {
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  try {
    return callback();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('runtime bloqueia mensagens programadas no processo principal', () => {
  withEnvironment({
    TICO_INSTANCE_ROLE: 'primary',
    TICO_INSTANCE_ID: 'community-runtime-primary',
  }, () => {
    assert.throws(() => getDefaultManager(), /instância dedicada/);
  });
});

test('runtime mantém um manager separado para cada instanceId secundário', () => {
  withEnvironment({
    TICO_INSTANCE_ROLE: 'secondary',
    TICO_INSTANCE_ID: 'community-runtime-client-a',
  }, () => {
    const first = getDefaultManager();
    const cached = getDefaultManager();
    const other = getDefaultManager('community-runtime-client-b');

    assert.equal(first.instanceId, 'community-runtime-client-a');
    assert.equal(cached, first);
    assert.equal(other.instanceId, 'community-runtime-client-b');
    assert.notEqual(other, first);
  });
});

test('runtime rejeita instanceId inválido antes de tocar na conexão', () => {
  withEnvironment({
    TICO_INSTANCE_ROLE: 'secondary',
    TICO_INSTANCE_ID: 'primary',
  }, () => {
    assert.throws(() => getDefaultManager(), /instanceId válido/);
  });
});
