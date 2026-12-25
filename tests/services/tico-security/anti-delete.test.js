'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { WAMessageStubType } = require('@whiskeysockets/baileys');
const {
  createAntiDeleteService,
  ANTI_DELETE_TTL_MS,
} = require('../../../src/services/tico-security/anti-delete');

const GROUP = '120363000000000000@g.us';
const PARTICIPANT = '5511999999999@s.whatsapp.net';

function createTextMessage(id, text, overrides = {}) {
  const { key: keyOverrides = {}, ...messageOverrides } = overrides;
  return {
    key: {
      remoteJid: GROUP,
      id,
      fromMe: false,
      participant: PARTICIPANT,
      ...keyOverrides,
    },
    pushName: 'Pessoa Teste',
    message: { conversation: text },
    ...messageOverrides,
  };
}

function createRevokeUpdate(id, groupJid = GROUP, options = {}) {
  return {
    key: { remoteJid: groupJid, id, fromMe: options.fromMe === true },
    update: {
      message: null,
      messageStubType: WAMessageStubType.REVOKE,
      ...(options.updateFromMe === true ? { key: { fromMe: true } } : {}),
    },
  };
}

function createSocket() {
  const ev = new EventEmitter();
  const sent = [];
  return {
    ev,
    sent,
    async sendMessage(jid, payload) {
      sent.push({ jid, payload });
      return {};
    },
  };
}

test('regista mensagens de texto em notify e recupera o texto quando Baileys sinaliza REVOKE', async () => {
  let enabled = true;
  const service = createAntiDeleteService({
    getGroupConfig: async () => ({ antiDeleteAtivo: enabled }),
    logger: { warn() {}, error() {} },
  });
  const socket = createSocket();
  const dispose = service.register(socket);

  await socket.ev.listeners('messages.upsert')[0]({
    type: 'notify',
    messages: [createTextMessage('text-1', 'Mensagem importante', {
      key: { participant: '123456789012345@lid', participantPn: PARTICIPANT },
    })],
  });

  assert.equal(service.getCacheSize(), 1);

  await socket.ev.listeners('messages.update')[0]([createRevokeUpdate('text-1')]);

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].jid, GROUP);
  assert.ok(socket.sent[0].payload.text.startsWith('🗑️ *ANTI-DELETE* · Autor: @5511999999999'));
  assert.deepEqual(socket.sent[0].payload.mentions, [PARTICIPANT]);
  assert.doesNotMatch(socket.sent[0].payload.text, /Pessoa Teste/u);
  assert.match(socket.sent[0].payload.text, /Mensagem importante/u);
  assert.equal(service.getCacheSize(), 0);

  assert.equal(dispose(), true);
  assert.equal(dispose(), false);
  assert.equal(socket.ev.listenerCount('messages.upsert'), 0);
  assert.equal(socket.ev.listenerCount('messages.update'), 0);
});

test('não recupera mensagens quando a revogação foi feita pelo próprio Tico', async () => {
  const service = createAntiDeleteService({
    getGroupConfig: async () => ({ antiDeleteAtivo: true }),
    logger: { warn() {}, error() {} },
  });
  const socket = createSocket();

  assert.equal(await service.captureMessage(createTextMessage('bot-delete-1', 'Removida pelo filtro')), true);
  await service.handleMessagesUpdate(socket, [
    createRevokeUpdate('bot-delete-1', GROUP, { fromMe: true }),
  ]);

  assert.equal(socket.sent.length, 0);
  assert.equal(service.getCacheSize(), 0);

  assert.equal(await service.captureMessage(createTextMessage('bot-delete-2', 'Outra mensagem removida')), true);
  await service.handleMessagesUpdate(socket, [
    createRevokeUpdate('bot-delete-2', GROUP, { updateFromMe: true }),
  ]);

  assert.equal(socket.sent.length, 0);
  assert.equal(service.getCacheSize(), 0);
});

test('ignora imagens, vídeos e legendas de mídia sem armazenar nem enviar avisos', async () => {
  const service = createAntiDeleteService({
    getGroupConfig: async () => ({ antiDeleteAtivo: true }),
    logger: { warn() {}, error() {} },
  });
  const socket = createSocket();
  service.register(socket);

  const messages = [
    {
      ...createTextMessage('image-1', ''),
      message: { imageMessage: { caption: 'legenda da imagem' } },
    },
    {
      ...createTextMessage('video-1', ''),
      message: { videoMessage: { caption: 'legenda do vídeo' } },
    },
  ];

  await socket.ev.listeners('messages.upsert')[0]({ type: 'notify', messages });
  assert.equal(service.getCacheSize(), 0);

  await socket.ev.listeners('messages.update')[0]([
    createRevokeUpdate('image-1'),
    createRevokeUpdate('video-1'),
  ]);
  assert.equal(socket.sent.length, 0);
});

test('só captura mensagens de grupos habilitados e não captura mensagens próprias ou privadas', async () => {
  let enabled = false;
  const service = createAntiDeleteService({
    getGroupConfig: async () => ({ antiDeleteAtivo: enabled }),
    logger: { warn() {}, error() {} },
  });

  assert.equal(await service.captureMessage(createTextMessage('disabled', 'Não guardar')), false);
  enabled = true;
  assert.equal(await service.captureMessage(createTextMessage('from-me', 'Do próprio bot', {
    key: { fromMe: true },
  })), false);
  assert.equal(await service.captureMessage(createTextMessage('private', 'Mensagem privada', {
    key: { remoteJid: PARTICIPANT },
  })), false);
  assert.equal(await service.captureMessage(createTextMessage('valid', 'Guardar')), true);
  assert.equal(service.getCacheSize(), 1);
});

test('não captura append histórico, mensagens sem texto ou conteúdo de visualização única', async () => {
  const service = createAntiDeleteService({
    getGroupConfig: async () => ({ antiDeleteAtivo: true }),
    logger: { warn() {}, error() {} },
  });
  const socket = createSocket();
  service.register(socket);
  const listener = socket.ev.listeners('messages.upsert')[0];

  await listener({
    type: 'append',
    messages: [createTextMessage('append', 'Mensagem histórica')],
  });
  await listener({
    type: 'notify',
    messages: [
      { ...createTextMessage('view-once', ''), message: { viewOnceMessage: { message: { conversation: 'segredo' } } } },
      { ...createTextMessage('empty', ''), message: { conversation: '   ' } },
    ],
  });

  assert.equal(service.getCacheSize(), 0);
});

test('expira entradas pelo TTL e limpa o cache quando um grupo desactiva o recurso', async () => {
  let currentTime = 1_000;
  let enabled = true;
  const service = createAntiDeleteService({
    getGroupConfig: async () => ({ antiDeleteAtivo: enabled }),
    now: () => currentTime,
    ttlMs: ANTI_DELETE_TTL_MS,
    logger: { warn() {}, error() {} },
  });

  assert.equal(await service.captureMessage(createTextMessage('expired', 'Expira')), true);
  currentTime += ANTI_DELETE_TTL_MS + 1;
  await service.handleMessagesUpdate(createSocket(), [createRevokeUpdate('expired')]);
  assert.equal(service.getCacheSize(), 0);

  assert.equal(await service.captureMessage(createTextMessage('clear', 'Limpar')), true);
  enabled = false;
  assert.equal(service.clearGroup(GROUP), 1);
  const socket = createSocket();
  await service.handleMessagesUpdate(socket, [createRevokeUpdate('clear')]);
  assert.equal(socket.sent.length, 0);
  assert.equal(service.getCacheSize(), 0);
});

test('aplica limite por grupo sem permitir que o cache cresça indefinidamente', async () => {
  const service = createAntiDeleteService({
    getGroupConfig: async () => ({ antiDeleteAtivo: true }),
    maxPerGroup: 2,
    maxTotal: 3,
    logger: { warn() {}, error() {} },
  });

  await service.captureMessage(createTextMessage('first', 'Primeira'));
  await service.captureMessage(createTextMessage('second', 'Segunda'));
  await service.captureMessage(createTextMessage('third', 'Terceira'));

  assert.equal(service.getCacheSize(), 2);
  const socket = createSocket();
  await service.handleMessagesUpdate(socket, [
    createRevokeUpdate('first'),
    createRevokeUpdate('third'),
  ]);

  assert.equal(socket.sent.length, 1);
  assert.match(socket.sent[0].payload.text, /Terceira/u);
});
