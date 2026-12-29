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

test('diagnósticos de tráfego e ciclos ociosos ficam somente no console', () => {
  const { consoleRef, calls } = createConsoleStub();
  const records = [];
  const logger = createBotLogger({ consoleRef, mongoose: { connection: { readyState: 1 } }, BotLog: { create: r => records.push(r) } });
  logger.install();
  for (const line of [
    '[Messages] upsert recebido — type=notify count=1 elegíveis=1',
    '[Messages] append histórico ignorado — 1 mensagem sem comando recente',
    '[Messages] Encaminhando ao roteador — jidType=g.us',
    '[Router] Mensagem interpretada — jidType=g.us comando=none interativo=false',
    '[PetScheduler] Nenhum grupo ativo, ciclo ignorado.',
    '[PetScheduler] Ciclo concluído — 0 spawns',
    '[PetScheduler] próximo spawn em 1min, pulando.',
  ]) consoleRef.log(line);
  assert.equal(records.length, 0);
  assert.equal(calls.log.length, 7);
  consoleRef.log('[Router] Mensagem interpretada — comando=perfil');
  consoleRef.warn('[Messages] Mensagem elegível recebida sem payload descodificado.');
  consoleRef.error('[PetScheduler] Falha no ciclo');
  assert.deepEqual(records.map(r => r.tipo), ['cmd', 'warn', 'erro']);
});

test('bloqueio de quota suspende apenas persistência e recupera após cinco minutos', async () => {
  const { consoleRef, calls } = createConsoleStub();
  let time = 1000, writes = 0;
  const logger = createBotLogger({
    consoleRef, mongoose: { connection: { readyState: 1 } },
    now: () => new Date(time),
    BotLog: { create: () => ++writes === 1 ? Promise.reject(new Error('you are over your space quota')) : Promise.resolve() },
  });
  logger.install();
  consoleRef.error('[Mongo] falha');
  await new Promise(resolve => setImmediate(resolve));
  consoleRef.warn('[Mongo] aguarda');
  assert.equal(writes, 1);
  assert.equal(calls.warn.length, 1);
  time += 300001;
  consoleRef.warn('[Mongo] recuperado');
  assert.equal(writes, 2);
});

test('limita gravações pendentes sem bloquear o console', async () => {
  const { consoleRef, calls } = createConsoleStub();
  const pending = [];
  const logger = createBotLogger({ consoleRef, mongoose: { connection: { readyState: 1 } }, BotLog: { create: () => new Promise(resolve => pending.push(resolve)) } });
  logger.install();
  for (let i = 0; i < 100; i++) consoleRef.log('evento ' + i);
  assert.equal(pending.length, 64);
  assert.equal(calls.log.length, 100);
  pending.forEach(resolve => resolve());
  await new Promise(resolve => setImmediate(resolve));
  consoleRef.log('novo');
  assert.equal(pending.length, 65);
  pending.at(-1)();
});
