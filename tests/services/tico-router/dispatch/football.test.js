'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createFootballCommandDispatcher } = require('../../../../src/services/tico-router/dispatch/football');

function setup(resolveAlias = () => null) {
  const calls = [];
  const futebolApiHandler = new Proxy({}, {
    get: (_target, method) => (...args) => calls.push([method, ...args]),
  });
  const diversaoHandler = new Proxy({}, {
    get: (_target, method) => (...args) => calls.push([method, ...args]),
  });
  const dispatch = createFootballCommandDispatcher({
    matchCmd: (command, expected) => command === expected,
    resolveFootballAlias: resolveAlias,
    VALID_PREFIXES: ['!', '.', '/', ','],
    futebolApiHandler,
    diversaoHandler,
  });
  const context = {
    sock: { id: 'socket' },
    msg: { key: { id: 'message' } },
    jid: 'grupo@g.us',
    cmdWord: '',
    caption: '',
    getPrefix: () => '/',
  };
  return { dispatch, calls, context };
}

test('despacha o menu de futebol com o prefixo do grupo', async () => {
  const { dispatch, calls, context } = setup();
  context.cmdWord = 'futebol';

  assert.equal(await dispatch(context), true);
  assert.deepEqual(calls, [[
    'handleFutebol', context.sock, context.msg, context.jid, '/',
  ]]);
});

test('resolve aliases internacionais e preserva os argumentos informados', async () => {
  const { dispatch, calls, context } = setup(command => (
    command === 'laliga' ? { action: 'matches', code: 'PD' } : null
  ));
  context.cmdWord = 'laliga';
  context.caption = '/laliga Real Madrid';

  assert.equal(await dispatch(context), true);
  assert.deepEqual(calls, [[
    'handleMatches', context.sock, context.msg, context.jid, ['PD', 'Real', 'Madrid'],
  ]]);
});

test('retorna false quando o comando não pertence ao domínio de futebol', async () => {
  const { dispatch, context, calls } = setup();
  context.cmdWord = 'menu';

  assert.equal(await dispatch(context), false);
  assert.deepEqual(calls, []);
});
