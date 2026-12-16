'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  createBotLogger,
  formatErrorDetails,
  isNoiseLog,
  logError,
  redactLogMessage,
} = require('../../src/services/tico-logger');

function createConsoleStub() {
  const calls = { log: [], info: [], warn: [], error: [] };
  const consoleRef = Object.fromEntries(
    Object.keys(calls).map(level => [level, (...args) => calls[level].push(args)])
  );
  return { consoleRef, calls };
}

test('formatErrorDetails preserva stack completa e cobre valores sem stack', () => {
  const error = new Error('falha simulada');
  assert.equal(formatErrorDetails(error), error.stack);
  assert.match(formatErrorDetails(error), /falha simulada/);
  assert.equal(formatErrorDetails(null), 'null');
  assert.equal(formatErrorDetails('falha'), '"falha"');
  assert.equal(formatErrorDetails({ code: 'E_TEST' }), '{"code":"E_TEST"}');
});

test('logError envia uma linha com escopo e contexto identificáveis', () => {
  const original = console.error;
  let captured;
  console.error = (...args) => { captured = args; };
  try {
    logError('PixDoar', new Error('falha teste'), 'na etapa de transferência');
    assert.equal(captured.length, 1);
    assert.match(captured[0], /^\[PixDoar\] na etapa de transferência:/);
    assert.match(captured[0], /falha teste/);
  } finally {
    console.error = original;
  }
});

test('Tico Logger filtra ruído interno mas preserva logs operacionais com escopo', () => {
  assert.equal(isNoiseLog('Closing session: 123'), true);
  assert.equal(isNoiseLog({ registrationId: 42 }), true);
  assert.equal(isNoiseLog('[Baileys/Recepção] Failed to decrypt message'), false);
  assert.equal(isNoiseLog('evento normal'), false);
});

test('Tico Logger instala e restaura interceptadores sem perder os níveis originais', () => {
  const { consoleRef, calls } = createConsoleStub();
  const logger = createBotLogger({ consoleRef });

  assert.equal(logger.install(), true);
  assert.equal(logger.installed, true);
  consoleRef.log('normal');
  consoleRef.info('informação');
  consoleRef.warn('aviso');
  consoleRef.error('erro');
  consoleRef.log('Closing open session');
  assert.equal(calls.log.length, 2);
  assert.equal(calls.warn.length, 1);
  assert.equal(calls.error.length, 1);
  assert.equal(logger.restore(), true);
  assert.equal(logger.installed, false);
  assert.equal(logger.restore(), false);
  consoleRef.log('depois');
  assert.equal(calls.log.length, 3);
});

test('Tico Logger persiste classificação, contexto e dados sensíveis redigidos', async () => {
  const { consoleRef, calls } = createConsoleStub();
  const records = [];
  const logger = createBotLogger({
    consoleRef,
    mongoose: { connection: { readyState: 1 } },
    BotLog: {
      create: record => {
        records.push(record);
        return Promise.resolve(record);
      },
    },
    now: () => new Date('2026-12-15T12:00:00.000Z'),
  });

  logger.install();
  consoleRef.log('[API] comando !perfil https://service.test?token=secret&key=another Bearer abc.def user@example.com +5565999999999');
  consoleRef.warn('[Cache] stale data');
  consoleRef.error('[Mongo] falha');
  logger.restore();

  assert.equal(records.length, 3);
  assert.equal(records[0].tipo, 'cmd');
  assert.equal(records[0].origem, 'API');
  assert.match(records[0].mensagem, /token=\[REDACTED\]/);
  assert.match(records[0].mensagem, /Bearer \[REDACTED\]/);
  assert.match(records[0].mensagem, /\[EMAIL\]/);
  assert.match(records[0].mensagem, /\[TELEFONE\]/);
  assert.equal(records[1].tipo, 'warn');
  assert.equal(records[2].tipo, 'erro');
  assert.equal(records[0].timestamp.toISOString(), '2026-12-15T12:00:00.000Z');
  assert.equal(calls.log.length, 1);
});

test('Tico Logger não persiste quando MongoDB não está pronto', () => {
  const { consoleRef } = createConsoleStub();
  let writes = 0;
  const logger = createBotLogger({
    consoleRef,
    mongoose: { connection: { readyState: 0 } },
    BotLog: { create: () => { writes++; } },
  });

  logger.persistLog('info', ['mensagem']);
  assert.equal(writes, 0);
});

test('redação remove credenciais de query string e números telefónicos', () => {
  const result = redactLogMessage('url?key=abc&password=xyz telefone +351912345678');
  assert.match(result, /key=\[REDACTED\]/);
  assert.match(result, /password=\[REDACTED\]/);
  assert.match(result, /\[TELEFONE\]/);
});
