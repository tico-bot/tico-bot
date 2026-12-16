'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createQuizCommandDispatcher } = require('../../../../src/services/tico-router/dispatch/quiz');

function setup(identifyUnknown = () => null) {
  const calls = [];
  const diversaoHandler = new Proxy({}, {
    get: (_target, method) => (...args) => calls.push([method, ...args]),
  });
  const sent = [];
  const dispatch = createQuizCommandDispatcher({
    matchCmd: (command, expected) => command === expected,
    identificarQuizDesconhecido: identifyUnknown,
    formatarCartaoTicoOrnamentado: (title, lines) => ({ title, lines }),
    compactarCabecalhoCartaoTico: card => card,
    diversaoHandler,
  });
  const context = {
    sock: { sendMessage: async (...args) => sent.push(args) },
    msg: { key: { id: 'message' } },
    jid: 'grupo@g.us',
    cmdWord: '',
    VALID_PREFIXES: ['!', '/', '.'],
    author: 'Pessoa',
    senderJid: '5511999999999@s.whatsapp.net',
    caption: '/quiz',
    modoInterfaceAtual: 'interativo',
    contactNames: {},
    getPrefix: () => '/',
  };
  return { dispatch, calls, sent, context };
}

test('despacha quiz com o modo de interface actual', async () => {
  const { dispatch, calls, context } = setup();
  context.cmdWord = 'quiz';

  assert.equal(await dispatch(context), true);
  assert.deepEqual(calls, [[
    'handleQuiz',
    context.sock,
    context.msg,
    context.jid,
    'Pessoa',
    '5511999999999@s.whatsapp.net',
    '/quiz',
    { modoInterface: 'interativo' },
  ]]);
});

test('informa quiz desconhecido e mantém a mensagem de ajuda', async () => {
  const { dispatch, sent, context } = setup(command => (
    command === 'quizxyz' ? { prefix: '/', comando: 'quizxyz' } : null
  ));
  context.cmdWord = 'quizxyz';

  assert.equal(await dispatch(context), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], context.jid);
  assert.match(sent[0][1].text.lines[0], /quizxyz/);
  assert.match(sent[0][1].text.lines[2], /quizhelp/);
});

test('comandos de pontos e ranking continuam no dispatcher de jogos', async () => {
  const { dispatch, calls, context } = setup();
  context.cmdWord = 'pontos';
  assert.equal(await dispatch(context), true);
  context.cmdWord = 'rankjogos';
  assert.equal(await dispatch(context), true);
  assert.equal(calls[0][0], 'handlePontos');
  assert.equal(calls[1][0], 'handleRankJogos');
});

test('retorna false quando nenhum comando do domínio corresponde', async () => {
  const { dispatch, calls, context } = setup();
  context.cmdWord = 'menu';

  assert.equal(await dispatch(context), false);
  assert.deepEqual(calls, []);
});
