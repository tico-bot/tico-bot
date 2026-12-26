'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  createTicoSentinelaRuntime,
  SENTINELA_AUTH_NAMESPACE,
} = require('../../src/services/tico-sentinela');

function createSocket() {
  return { ev: new EventEmitter(), user: null, end(error) { this.endError = error; } };
}

test('usa namespace isolado e encaminha somente mensagens novas de grupos pelos filtros com socket admin', async () => {
  const observerSocket = createSocket();
  const adminSocket = { user: { id: 'admin@s.whatsapp.net' } };
  const authCalls = [];
  const processed = [];
  const auditedReceipts = [];
  const auditedForwarding = [];
  const capturedDelete = [];
  const capturedEdit = [];
  const handledDeleteUpdates = [];
  const handledEditUpdates = [];
  const logger = { log() {}, warn() {}, error() {}, baileys: {} };
  const runtime = createTicoSentinelaRuntime({
    makeWASocket: options => {
      assert.equal(options.markOnlineOnConnect, false);
      return observerSocket;
    },
    resolveWhatsAppVersion: async () => ({ version: [2, 3000, 1], source: 'test' }),
    useMongoAuthState: async options => {
      authCalls.push(options);
      return { state: {}, saveCreds: async () => {} };
    },
    clearMongoAuthState: async () => {},
    getAdminSocket: () => adminSocket,
    processObservedMessageForFilters: async (sock, msg, runtimeContext) => {
      processed.push({ sock, msg, runtimeContext });
      return true;
    },
    antiLinkAudit: {
      registrarRecepcaoSocket: event => {
        auditedReceipts.push(event);
        return { mensagemId: event.message.key.id };
      },
      registrarEncaminhamento: event => auditedForwarding.push(event),
      registrarEtapaAntiLink: event => auditedForwarding.push(event),
    },
    antiDeleteService: {
      captureMessage: async msg => capturedDelete.push(msg.key.id),
      handleMessagesUpdate: async (sock, updates) => handledDeleteUpdates.push({ sock, updates }),
    },
    antiEditService: {
      captureMessage: async msg => capturedEdit.push(msg.key.id),
      handleMessagesUpdate: async (sock, updates) => handledEditUpdates.push({ sock, updates }),
    },
    logger,
  });

  await runtime.start();
  assert.equal(authCalls[0].namespace, SENTINELA_AUTH_NAMESPACE);
  observerSocket.ev.emit('messages.upsert', {
    type: 'append',
    messages: [{ key: { remoteJid: 'grupo@g.us', id: 'old' }, message: {} }],
  });
  observerSocket.ev.emit('messages.upsert', {
    type: 'notify',
    messages: [
      { key: { remoteJid: 'privado@s.whatsapp.net', id: 'private' }, message: {} },
      { key: { remoteJid: 'grupo@g.us', id: 'group', fromMe: false }, message: {} },
    ],
  });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(processed.length, 1);
  assert.equal(auditedReceipts.length, 2);
  assert.equal(auditedReceipts[0].origemSocket, 'sentinela');
  assert.equal(auditedReceipts[0].tipoUpsert, 'append');
  assert.equal(auditedReceipts[0].elegivelParaProcessamento, false);
  assert.equal(auditedReceipts[0].motivoElegibilidade, 'upsert-nao-notify');
  assert.equal(auditedReceipts[1].tipoUpsert, 'notify');
  assert.equal(auditedReceipts[1].elegivelParaProcessamento, true);
  assert.equal(auditedReceipts[1].socketPrincipalDisponivel, true);
  assert.equal(auditedForwarding.length, 1);
  assert.equal(auditedForwarding[0].contexto.mensagemId, 'group');
  assert.equal(auditedForwarding[0].sucesso, true);
  assert.equal(processed[0].runtimeContext.antiLinkAudit.registrarEtapaAntiLink instanceof Function, true);
  assert.equal(processed[0].runtimeContext.auditContext.mensagemId, 'group');
  assert.equal(processed[0].sock, adminSocket);
  assert.equal(processed[0].msg.key.id, 'group');
  assert.deepEqual(capturedDelete, ['group']);
  assert.deepEqual(capturedEdit, ['group']);

  const updates = [{ key: { remoteJid: 'grupo@g.us', id: 'group' }, update: {} }];
  observerSocket.ev.emit('messages.update', updates);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(handledDeleteUpdates[0].sock, adminSocket);
  assert.equal(handledEditUpdates[0].sock, adminSocket);
  assert.equal(handledDeleteUpdates[0].updates, updates);
  assert.equal(handledEditUpdates[0].updates, updates);

  assert.equal(runtime.isRunning(), true);
  await runtime.stop();
  assert.equal(runtime.isRunning(), false);
  assert.equal(observerSocket.ev.listenerCount('messages.upsert'), 0);
});

test('não processa mensagens quando o Tico principal não está conectado', async () => {
  const socket = createSocket();
  let calls = 0;
  const auditedReceipts = [];
  const auditedForwarding = [];
  const runtime = createTicoSentinelaRuntime({
    makeWASocket: () => socket,
    resolveWhatsAppVersion: async () => ({ version: [2, 3000, 1], source: 'test' }),
    useMongoAuthState: async () => ({ state: {}, saveCreds: async () => {} }),
    clearMongoAuthState: async () => {},
    getAdminSocket: () => null,
    processObservedMessageForFilters: async () => { calls += 1; },
    antiLinkAudit: {
      registrarRecepcaoSocket: event => {
        auditedReceipts.push(event);
        return { mensagemId: event.message.key.id };
      },
      registrarEncaminhamento: event => auditedForwarding.push(event),
    },
    logger: { log() {}, warn() {}, error() {} },
  });
  await runtime.start();
  socket.ev.emit('messages.upsert', {
    type: 'notify',
    messages: [{ key: { remoteJid: 'grupo@g.us', id: 'group' }, message: {} }],
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 0);
  assert.equal(auditedReceipts.length, 1);
  assert.equal(auditedReceipts[0].elegivelParaProcessamento, false);
  assert.equal(auditedReceipts[0].motivoElegibilidade, 'socket-principal-indisponivel');
  assert.equal(auditedForwarding.length, 0);
  await runtime.stop();
});
