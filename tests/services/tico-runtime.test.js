'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.TICO_SOUND_STICKER_CACHE_FILE = path.join(os.tmpdir(), 'tico-sound-cache-runtime-' + process.pid + '.json');
const { EventEmitter } = require('node:events');
const {
  registerProcessGuards,
  createFatalShutdown,
} = require('../../src/services/tico-runtime');
const { getCachedSoundSticker, clearSoundStickerCache } = require('../../src/services/tico-media/sound-sticker-cache');
test.after(() => {
  try { fs.rmSync(process.env.TICO_SOUND_STICKER_CACHE_FILE, { force: true }); } catch { /* ignore */ }
  delete process.env.TICO_SOUND_STICKER_CACHE_FILE;
});

test('regista e remove os guards de processo sem duplicar a API pública', async () => {
  const processRef = new EventEmitter();
  processRef.exit = () => { processRef.exitCalls = (processRef.exitCalls || 0) + 1; };
  const logs = [];
  const logger = { error: (...args) => logs.push(args) };
  let saved = 0;
  let released = 0;

  const dispose = registerProcessGuards({
    processRef,
    saveData: () => { saved += 1; },
    releaseLock: async () => { released += 1; },
    logger,
  });

  assert.equal(processRef.listenerCount('unhandledRejection'), 1);
  assert.equal(processRef.listenerCount('uncaughtException'), 1);
  assert.equal(processRef.listenerCount('SIGINT'), 1);
  assert.equal(processRef.listenerCount('SIGTERM'), 1);

  processRef.emit('unhandledRejection', new Error('erro controlado'));
  assert.equal(logs.length, 1);
  await processRef.listeners('SIGTERM')[0]();
  assert.equal(saved, 1);
  assert.equal(released, 1);
  assert.equal(processRef.exitCalls, 1);

  assert.equal(dispose(), true);
  assert.equal(dispose(), false);
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
});

test('usa o encerramento gracioso personalizado uma única vez para SIGTERM e SIGINT', async () => {
  const processRef = new EventEmitter();
  const events = [];
  processRef.exit = code => events.push('exit:' + code);
  const dispose = registerProcessGuards({
    processRef,
    gracefulShutdown: async signal => {
      events.push('cleanup:' + signal);
    },
    releaseLock: async () => events.push('release-fallback'),
    logger: { error() {} },
  });

  const sigterm = processRef.listeners('SIGTERM')[0];
  const sigint = processRef.listeners('SIGINT')[0];
  await Promise.all([sigterm('SIGTERM'), sigint('SIGINT')]);

  assert.deepEqual(events, ['cleanup:SIGTERM', 'exit:0']);
  dispose();
});

test('encerramento fatal fecha o socket, liberta o lock e só executa uma vez', async () => {
  let socket = { end(error) { this.error = error; } };
  let scheduled = null;
  let releases = 0;
  const cleanupSteps = [];
  const exits = [];
  const logs = [];

  const runtime = createFatalShutdown({
    getSocket: () => socket,
    setSocket: value => { socket = value; },
    beforeExit: async () => { cleanupSteps.push('secondary-instances-stopped'); },
    releaseLock: async () => {
      releases += 1;
      cleanupSteps.push('lock-released');
    },
    processRef: { exit: code => exits.push(code) },
    setTimeoutFn: (fn, ms) => { scheduled = { fn, ms }; return scheduled; },
    logger: { error: (...args) => logs.push(args) },
  });

  assert.equal(runtime.isShuttingDown(), false);
  assert.equal(runtime.shutdown('falha de teste', new Error('detalhe')), true);
  assert.equal(runtime.shutdown('segunda chamada'), false);
  assert.equal(runtime.isShuttingDown(), true);
  assert.equal(socket, null);
  assert.match(scheduled.ms.toString(), /^300$/);
  assert.match(logs[0][0], /Encerramento preventivo/);

  await scheduled.fn();
  assert.equal(releases, 1);
  assert.deepEqual(cleanupSteps, ['secondary-instances-stopped', 'lock-released']);
  assert.deepEqual(exits, [1]);
});

test('regista messages.upsert, filtra cada mensagem e mantém a deduplicação', async () => {
  const socket = { ev: new EventEmitter() };
  const delivered = [];
  const auditedReceipts = [];
  const primaryVisibilityRecords = [];
  const handledAuditContexts = [];
  const logs = [];
  const warnings = [];
  const errors = [];
  const logger = {
    log: (...args) => logs.push(args),
    warn: (...args) => warnings.push(args),
    error: (...args) => errors.push(args),
  };
  const duplicateIds = new Set(['duplicate']);
  const dispose = require('../../src/services/tico-runtime').registerMessageUpsertEvent(socket, {
    shouldProcessMessageUpsert: (_type, message) => message?.eligible === true,
    isDuplicateMessageUpsert: message => {
      if (message.key.id === 'duplicate') {
        assert.ok(auditedReceipts.some(item => item.message.key.id === 'duplicate'));
      }
      return duplicateIds.has(message.key.id);
    },
    handleMessage: async (_sock, message, runtimeContext) => {
      delivered.push(message.key.id);
      handledAuditContexts.push(runtimeContext);
    },
    groupStatusWatch: {
      recordPrimaryMessage: message => primaryVisibilityRecords.push(message.key.id),
    },
    antiLinkAudit: {
      registrarRecepcaoSocket: event => {
        auditedReceipts.push(event);
        return { incidenteId: 'inc-' + event.message.key.id };
      },
    },
    logger,
  });

  const batch = [
    { eligible: true, key: { id: 'normal', remoteJid: 'grupo@g.us' }, message: { conversation: '/menu' } },
    { eligible: true, key: { id: 'from-me', fromMe: true, remoteJid: 'grupo@g.us' }, message: { conversation: '/menu' } },
    { eligible: true, key: { id: 'missing-payload', remoteJid: 'grupo@g.us' } },
    { eligible: true, key: { id: 'duplicate', remoteJid: 'grupo@g.us' }, message: { conversation: '/menu' } },
    { eligible: false, key: { id: 'historical', remoteJid: 'grupo@g.us' }, message: { conversation: '/menu' } },
  ];

  const listener = socket.ev.listeners('messages.upsert')[0];
  await listener({ messages: batch, type: 'notify' });
  await listener({
    type: 'append',
    messages: [{
      eligible: false,
      key: { id: 'append-event', remoteJid: 'grupo@g.us' },
      message: { extendedTextMessage: { text: 'não persistir texto' } },
    }],
  });

  assert.deepEqual(delivered, ['normal']);
  assert.deepEqual(primaryVisibilityRecords, ['normal', 'from-me', 'missing-payload', 'duplicate', 'historical', 'append-event']);
  assert.equal(handledAuditContexts.length, 1);
  assert.equal(handledAuditContexts[0].auditContext.incidenteId, 'inc-normal');
  assert.equal(typeof handledAuditContexts[0].antiLinkAudit.registrarRecepcaoSocket, 'function');
  assert.equal(auditedReceipts.length, 6);
  assert.equal(auditedReceipts[5].tipoUpsert, 'append');
  assert.equal(auditedReceipts[5].motivoElegibilidade, 'rejeitada-pela-politica-upsert');
  assert.equal(auditedReceipts[0].origemSocket, 'tico-principal');
  assert.equal(auditedReceipts[0].elegivelParaProcessamento, true);
  assert.equal(auditedReceipts[1].motivoElegibilidade, 'mensagem-propria');
  assert.equal(auditedReceipts[2].motivoElegibilidade, 'payload-nao-descodificado');
  assert.equal(auditedReceipts[4].elegivelPorPolitica, false);
  assert.equal(warnings.length, 1);
  assert.ok(logs.some(args => String(args[0]).includes('Mensagem duplicada ignorada')));
  assert.ok(logs.some(args => String(args[0]).includes('count=5 elegíveis=4')));
  assert.equal(dispose(), true);
  assert.equal(dispose(), false);
  assert.equal(socket.ev.listenerCount('messages.upsert'), 0);
});

test('uma falha num handler não impede o processamento das mensagens seguintes', async () => {
  const socket = { ev: new EventEmitter() };
  const delivered = [];
  const errors = [];
  const runtime = require('../../src/services/tico-runtime');

  runtime.registerMessageUpsertEvent(socket, {
    shouldProcessMessageUpsert: () => true,
    isDuplicateMessageUpsert: () => false,
    handleMessage: async (_sock, message) => {
      delivered.push(message.key.id);
      if (message.key.id === 'broken') throw new Error('falha simulada');
    },
    logger: {
      log() {},
      warn() {},
      error: (...args) => errors.push(args),
    },
  });

  const listener = socket.ev.listeners('messages.upsert')[0];
  await listener({
    type: 'notify',
    messages: [
      { key: { id: 'broken', remoteJid: '5511999999999@s.whatsapp.net' }, message: {} },
      { key: { id: 'next', remoteJid: '5511999999999@s.whatsapp.net' }, message: {} },
    ],
  });

  assert.deepEqual(delivered, ['broken', 'next']);
  assert.equal(errors.length, 1);
  assert.match(String(errors[0][0]), /MessageHandler/);
});

test('guarda figurinhas sonoras antes do filtro de comandos do runtime', async () => {
  clearSoundStickerCache();
  const socket = { ev: new EventEmitter() };
  const dispose = require('../../src/services/tico-runtime').registerMessageUpsertEvent(socket, {
    shouldProcessMessageUpsert: () => false,
    isDuplicateMessageUpsert: () => false,
    handleMessage: async () => {
      throw new Error('uma figurinha normal não deve ser encaminhada ao roteador');
    },
    logger: { log() {}, warn() {}, error() {} },
  });

  const audioMessage = {
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 4,
    mediaKey: Buffer.alloc(32, 2),
    directPath: '/sound-cache/runtime-test',
  };
  const original = {
    key: {
      remoteJid: 'sound-cache@g.us',
      id: 'sound-sticker-1',
      fromMe: false,
      participant: '5511999999999@s.whatsapp.net',
    },
    message: {
      audioStickerMessage: {
        message: {
          stickerMessage: { mimetype: 'image/webp', audioMessage },
        },
      },
    },
  };

  await socket.ev.listeners('messages.upsert')[0]({ type: 'notify', messages: [original] });

  const cached = getCachedSoundSticker('sound-cache@g.us', 'sound-sticker-1');
  assert.equal(cached.key.id, 'sound-sticker-1');
  assert.equal(cached.audioMessage, audioMessage);
  assert.equal(dispose(), true);
  clearSoundStickerCache();
});
