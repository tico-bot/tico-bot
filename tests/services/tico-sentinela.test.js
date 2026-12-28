'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createGroupStatusWatch } = require('../../src/services/tico-security/group-status-watch');
const { EventEmitter } = require('node:events');
const {
  createTicoSentinelaRuntime,
  SENTINELA_AUTH_NAMESPACE,
  normalizePairingPhoneNumber,
} = require('../../src/services/tico-sentinela');

function createSocket() {
  return { ev: new EventEmitter(), user: null, end(error) { this.endError = error; } };
}

test('normaliza o número internacional para o formato aceite pelo Baileys', () => {
  assert.equal(normalizePairingPhoneNumber('+55 (11) 99999-9999'), '5511999999999');
  assert.equal(normalizePairingPhoneNumber('0055 11 99999-9999'), '');
  assert.equal(normalizePairingPhoneNumber('abc'), '');
  assert.equal(normalizePairingPhoneNumber('123'), '');
});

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
  assert.equal(auditedReceipts[0].motivoElegibilidade, 'upsert-nao-elegivel');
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

test('consulta Status recentes apenas quando uma mensagem notify é exclusiva da Sentinela', async () => {
  const observerSocket = createSocket();
  const adminSocket = { user: { id: 'admin@s.whatsapp.net' } };
  const watch = createGroupStatusWatch({ visibilityGraceMs: 10 });
  const lookups = [];
  const runtime = createTicoSentinelaRuntime({
    makeWASocket: () => observerSocket,
    resolveWhatsAppVersion: async () => ({ version: [2, 3000, 1], source: 'test' }),
    useMongoAuthState: async () => ({ state: {}, saveCreds: async () => {} }),
    clearMongoAuthState: async () => {},
    getAdminSocket: () => adminSocket,
    processObservedMessageForFilters: async () => true,
    groupStatusWatch: watch,
    consultRecentGroupStatusesForInvisibleMessage: async (sock, trigger) => {
      lookups.push({
        sock,
        triggerId: trigger.key.id,
        statusIds: watch.getRecentGroupStatuses(trigger.key.remoteJid).map(message => message.key.id),
      });
      return { consulted: lookups[lookups.length - 1].statusIds.length };
    },
    logger: { log() {}, warn() {}, error() {}, baileys: {} },
  });

  const now = Math.floor(Date.now() / 1000);
  const status = {
    key: { remoteJid: 'grupo@g.us', participant: '5511999999999@s.whatsapp.net', id: 'status-cached', fromMe: false },
    statusKind: 'group',
    messageTimestamp: now,
    message: { groupStatusMessageV2: { message: { extendedTextMessage: { text: 'Status de teste' } } } },
  };
  const hiddenMessage = {
    key: { remoteJid: 'grupo@g.us', participant: '5511888888888@s.whatsapp.net', id: 'sentinela-only', fromMe: false },
    messageTimestamp: now,
    message: { conversation: 'mensagem que apenas a sessão observadora recebeu' },
  };
  const visibleMessage = {
    key: { remoteJid: 'grupo@g.us', participant: '5511777777777@s.whatsapp.net', id: 'received-by-both', fromMe: false },
    messageTimestamp: now,
    message: { conversation: 'mensagem também recebida pelo administrador' },
  };

  await runtime.start();
  const onMessagesUpsert = observerSocket.ev.listeners('messages.upsert')[0];

  await onMessagesUpsert({ type: 'notify', messages: [status] });
  await onMessagesUpsert({ type: 'notify', messages: [hiddenMessage] });
  await new Promise(resolve => setTimeout(resolve, 25));

  assert.equal(lookups.length, 1);
  assert.equal(lookups[0].sock, adminSocket);
  assert.equal(lookups[0].triggerId, 'sentinela-only');
  assert.deepEqual(lookups[0].statusIds, ['status-cached']);

  watch.recordPrimaryMessage(visibleMessage);
  await onMessagesUpsert({ type: 'notify', messages: [visibleMessage] });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(lookups.length, 1, 'mensagem também recebida pelo admin não consulta Status');

  await onMessagesUpsert({ type: 'notify', messages: [hiddenMessage] });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(lookups.length, 1, 'a mesma mensagem exclusiva não repete a consulta');

  await runtime.stop();
  watch.dispose();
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


test('encaminha Status de grupo recente recebido como append e ignora histórico, reações e mensagens comuns', async () => {
  const socket = createSocket();
  const adminSocket = { user: { id: 'admin@s.whatsapp.net' } };
  const processed = [];
  const auditedReceipts = [];
  const auditedForwarding = [];
  const capturedDelete = [];
  const capturedEdit = [];
  const now = Math.floor(Date.now() / 1000);

  const runtime = createTicoSentinelaRuntime({
    makeWASocket: () => socket,
    resolveWhatsAppVersion: async () => ({ version: [2, 3000, 1], source: 'test' }),
    useMongoAuthState: async () => ({ state: {}, saveCreds: async () => {} }),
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
    },
    antiDeleteService: {
      captureMessage: async msg => capturedDelete.push(msg.key.id),
      handleMessagesUpdate: async () => {},
    },
    antiEditService: {
      captureMessage: async msg => capturedEdit.push(msg.key.id),
      handleMessagesUpdate: async () => {},
    },
    logger: { log() {}, warn() {}, error() {}, baileys: {} },
  });

  const makeStatus = (id, overrides = {}) => ({
    key: {
      remoteJid: 'grupo@g.us',
      participant: '5511999999999@s.whatsapp.net',
      id,
      fromMe: false,
    },
    statusKind: 'group',
    messageTimestamp: now,
    message: {
      groupStatusMessageV2: {
        message: { extendedTextMessage: { text: 'Status publicado' } },
      },
    },
    ...overrides,
  });

  await runtime.start();
  socket.ev.emit('messages.upsert', {
    type: 'append',
    messages: [
      makeStatus('status-recente'),
      makeStatus('status-expirado', { messageTimestamp: now - (24 * 60 * 60) - 5 }),
      {
        key: { remoteJid: 'grupo@g.us', participant: '5511999999999@s.whatsapp.net', id: 'append-normal' },
        messageTimestamp: now,
        message: { conversation: 'mensagem histórica comum' },
      },
      makeStatus('status-reacao', { message: { reactionMessage: { text: '❤️' } } }),
    ],
  });
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(processed.map(item => item.msg.key.id), ['status-recente']);
  assert.equal(processed[0].sock, adminSocket);
  assert.equal(processed[0].runtimeContext.auditContext.mensagemId, 'status-recente');
  assert.equal(auditedReceipts.length, 4);
  assert.equal(auditedReceipts[0].elegivelPorPolitica, true);
  assert.equal(auditedReceipts[0].motivoElegibilidade, 'status-grupo-append');
  assert.equal(auditedReceipts[1].elegivelPorPolitica, false);
  assert.equal(auditedReceipts[1].motivoElegibilidade, 'status-grupo-fora-da-validade');
  assert.equal(auditedReceipts[2].elegivelPorPolitica, false);
  assert.equal(auditedReceipts[3].elegivelPorPolitica, false);
  assert.equal(auditedForwarding.length, 1);
  assert.deepEqual(capturedDelete, [], 'Status não deve entrar no cache do Anti-Delete');
  assert.deepEqual(capturedEdit, [], 'Status não deve entrar no cache do Anti-Edit');

  await runtime.stop();
});


test('gera o código de pareamento da Sentinela sem apresentar QR Code', async () => {
  const socket = createSocket();
  const requestedNumbers = [];
  const output = [];
  socket.requestPairingCode = async phoneNumber => {
    requestedNumbers.push(phoneNumber);
    return 'ABCD-EFGH';
  };

  const runtime = createTicoSentinelaRuntime({
    makeWASocket: () => socket,
    resolveWhatsAppVersion: async () => ({ version: [2, 3000, 1], source: 'test' }),
    useMongoAuthState: async () => ({
      state: { creds: { registered: false } },
      saveCreds: async () => {},
    }),
    clearMongoAuthState: async () => {},
    getAdminSocket: () => null,
    processObservedMessageForFilters: async () => true,
    pairingPhoneNumber: '+55 (11) 99999-9999',
    logger: {
      log: (...args) => output.push(args.join(' ')),
      warn() {},
      error: (...args) => output.push(args.join(' ')),
    },
  });

  await runtime.start();
  const onConnectionUpdate = socket.ev.listeners('connection.update')[0];
  await onConnectionUpdate({ qr: 'qr-payload-not-to-be-printed' });
  await onConnectionUpdate({ qr: 'duplicate-qr-event' });

  assert.deepEqual(requestedNumbers, ['5511999999999']);
  assert.ok(output.some(line => line.includes('ABCD-EFGH')));
  assert.ok(output.some(line => line.includes('TICO SENTINELA — PAREAMENTO WHATSAPP')));
  assert.ok(output.some(line => line.includes(String.fromCharCode(27) + '[1;97;42m') && line.includes('CÓDIGO: ABCD-EFGH')));
  assert.ok(output.some(line => line.includes('Conectar com número de telefone')));
  assert.ok(!output.some(line => line.includes('ESCANEIE O QR CODE')));
  await runtime.stop();
});

test('não solicita código quando a sessão da Sentinela já está registada', async () => {
  const socket = createSocket();
  let pairingRequests = 0;
  socket.requestPairingCode = async () => {
    pairingRequests += 1;
    return 'ABCD-EFGH';
  };
  const output = [];

  const runtime = createTicoSentinelaRuntime({
    makeWASocket: () => socket,
    resolveWhatsAppVersion: async () => ({ version: [2, 3000, 1], source: 'test' }),
    useMongoAuthState: async () => ({
      state: { creds: { registered: true } },
      saveCreds: async () => {},
    }),
    clearMongoAuthState: async () => {},
    getAdminSocket: () => null,
    processObservedMessageForFilters: async () => true,
    logger: {
      log: (...args) => output.push(args.join(' ')),
      warn() {},
      error: (...args) => output.push(args.join(' ')),
    },
  });

  await runtime.start();
  const onConnectionUpdate = socket.ev.listeners('connection.update')[0];
  await onConnectionUpdate({ qr: 'qr-should-be-ignored' });

  assert.equal(pairingRequests, 0);
  assert.equal(output.some(line => line.includes('TICO_SENTINELA_PHONE_NUMBER')), false);
  await runtime.stop();
});

test('informa quando o número de pareamento não está configurado', async () => {
  const socket = createSocket();
  let pairingRequests = 0;
  socket.requestPairingCode = async () => {
    pairingRequests += 1;
    return 'ABCD-EFGH';
  };
  const errors = [];

  const runtime = createTicoSentinelaRuntime({
    makeWASocket: () => socket,
    resolveWhatsAppVersion: async () => ({ version: [2, 3000, 1], source: 'test' }),
    useMongoAuthState: async () => ({
      state: { creds: { registered: false } },
      saveCreds: async () => {},
    }),
    clearMongoAuthState: async () => {},
    getAdminSocket: () => null,
    processObservedMessageForFilters: async () => true,
    logger: { log() {}, warn() {}, error: (...args) => errors.push(args.join(' ')) },
  });

  await runtime.start();
  const onConnectionUpdate = socket.ev.listeners('connection.update')[0];
  await onConnectionUpdate({ qr: 'qr-not-to-be-printed' });

  assert.equal(pairingRequests, 0);
  assert.ok(errors.some(message => message.includes('TICO_SENTINELA_PHONE_NUMBER')));
  await runtime.stop();
});

test('aguarda a persistência das credenciais pendentes antes de encerrar', async () => {
  const socket = createSocket();
  let releaseSave;
  let markSaveStarted;
  const saveStarted = new Promise(resolve => { markSaveStarted = resolve; });
  const output = [];

  const runtime = createTicoSentinelaRuntime({
    makeWASocket: () => socket,
    resolveWhatsAppVersion: async () => ({ version: [2, 3000, 1], source: 'test' }),
    useMongoAuthState: async () => ({
      state: { creds: { registered: true } },
      saveCreds: () => new Promise(resolve => {
        releaseSave = resolve;
        markSaveStarted();
      }),
    }),
    clearMongoAuthState: async () => {},
    getAdminSocket: () => null,
    processObservedMessageForFilters: async () => true,
    logger: {
      log: (...args) => output.push(args.join(' ')),
      warn: (...args) => output.push(args.join(' ')),
      error: (...args) => output.push(args.join(' ')),
    },
  });

  await runtime.start();
  socket.ev.emit('creds.update');
  await saveStarted;

  let stopped = false;
  const stopping = runtime.stop().then(() => { stopped = true; });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(stopped, false, 'stop() deve aguardar a gravação ainda pendente');
  releaseSave();
  await stopping;

  assert.equal(stopped, true);
  assert.equal(socket.ev.listenerCount('creds.update'), 0);
});

test('preserva as credenciais e suspende a reconexão automática quando o WhatsApp devolve loggedOut', async () => {
  const socket = createSocket();
  let clearCalls = 0;
  let reconnectSchedules = 0;
  const errors = [];
  const loggedOutError = new Error('logged out');
  loggedOutError.output = { statusCode: 401 };

  const runtime = createTicoSentinelaRuntime({
    makeWASocket: () => socket,
    resolveWhatsAppVersion: async () => ({ version: [2, 3000, 1], source: 'test' }),
    useMongoAuthState: async () => ({
      state: { creds: { registered: true } },
      saveCreds: async () => {},
    }),
    clearMongoAuthState: async () => { clearCalls += 1; },
    getAdminSocket: () => null,
    processObservedMessageForFilters: async () => true,
    DisconnectReason: { loggedOut: 401 },
    setTimeoutFn: () => {
      reconnectSchedules += 1;
      return { unref() {} };
    },
    clearTimeoutFn: () => {},
    logger: { log() {}, warn() {}, error: (...args) => errors.push(args.join(' ')) },
  });

  await runtime.start();
  const onConnectionUpdate = socket.ev.listeners('connection.update')[0];
  await onConnectionUpdate({
    connection: 'close',
    lastDisconnect: { error: loggedOutError },
  });

  assert.equal(clearCalls, 0, 'credenciais não podem ser apagadas automaticamente');
  assert.equal(reconnectSchedules, 0, 'o runtime não deve recriar credenciais nem solicitar novo código');
  assert.equal(runtime.getStatus().reconnectScheduled, false);
  assert.ok(errors.some(message => message.includes('credenciais foram preservadas')));

  await runtime.stop();
});
