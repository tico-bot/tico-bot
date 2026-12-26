'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  createAntiEditService,
  ANTI_EDIT_TTL_MS,
} = require('../../../src/services/tico-security/anti-edit');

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

function createEditUpdate(id, text, options = {}) {
  return {
    key: {
      remoteJid: options.groupJid || GROUP,
      id,
      fromMe: options.fromMe === true,
      participant: options.participant || PARTICIPANT,
      ...(options.participantPn ? { participantPn: options.participantPn } : {}),
    },
    update: {
      message: {
        editedMessage: {
          message: options.message || { conversation: text },
        },
      },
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

test('captura texto novo e compara a versão original com a editada usando messages.update do Baileys', async () => {
  const service = createAntiEditService({
    getGroupConfig: async () => ({ antiEditAtivo: true }),
    logger: { warn() {}, error() {} },
  });
  const socket = createSocket();
  const dispose = service.register(socket);

  await socket.ev.listeners('messages.upsert')[0]({
    type: 'notify',
    messages: [createTextMessage('edit-1', 'A reunião será às 15h.', {
      key: { participant: '123456789012345@lid', participantPn: PARTICIPANT },
    })],
  });

  assert.equal(service.getCacheSize(), 1);

  await socket.ev.listeners('messages.update')[0]([
    createEditUpdate('edit-1', 'A reunião será às 20h.', {
      participant: '123456789012345@lid',
      participantPn: PARTICIPANT,
    }),
  ]);

  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].jid, GROUP);
  const linhasDoAviso = socket.sent[0].payload.text.split('\n');
  assert.equal(linhasDoAviso[0], '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┓');
  assert.equal(linhasDoAviso[1], '┋✦ RESPOSTA ✦');
  assert.equal(linhasDoAviso[2], '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┛');
  assert.ok(linhasDoAviso[3].startsWith('┋• ✏️ *ANTI-EDIT* · Autor: *@5511999999999*'));
  assert.equal(linhasDoAviso.at(-1), '┋━━━━━━━━━━━━━━━━━━━━');
  assert.ok(linhasDoAviso.slice(3).every(linha => linha.startsWith('┋')));
  assert.deepEqual(socket.sent[0].payload.mentions, [PARTICIPANT]);
  assert.match(socket.sent[0].payload.text, /A reunião será às 15h\./u);
  assert.match(socket.sent[0].payload.text, /A reunião será às 20h\./u);
  assert.doesNotMatch(socket.sent[0].payload.text, /Pessoa Teste/u);

  // Uma edição posterior compara a versão imediatamente anterior à nova alteração.
  await socket.ev.listeners('messages.update')[0]([
    createEditUpdate('edit-1', 'A reunião será às 21h.'),
  ]);
  assert.equal(socket.sent.length, 2);
  assert.match(socket.sent[1].payload.text, /A reunião será às 20h\./u);
  assert.match(socket.sent[1].payload.text, /A reunião será às 21h\./u);
  assert.equal(service.getCacheSize(), 1);

  assert.equal(dispose(), true);
  assert.equal(dispose(), false);
  assert.equal(socket.ev.listenerCount('messages.upsert'), 0);
  assert.equal(socket.ev.listenerCount('messages.update'), 0);
});

test('ignora grupos desactivados, mensagens próprias, conversas privadas e conteúdos que não sejam texto', async () => {
  let enabled = false;
  const service = createAntiEditService({
    getGroupConfig: async () => ({ antiEditAtivo: enabled }),
    logger: { warn() {}, error() {} },
  });

  assert.equal(await service.captureMessage(createTextMessage('disabled', 'Não guardar')), false);

  enabled = true;
  assert.equal(await service.captureMessage(createTextMessage('from-me', 'Do próprio Tico', {
    key: { fromMe: true },
  })), false);
  assert.equal(await service.captureMessage(createTextMessage('private', 'Mensagem privada', {
    key: { remoteJid: PARTICIPANT },
  })), false);
  assert.equal(await service.captureMessage({
    ...createTextMessage('media', ''),
    message: { imageMessage: { caption: 'legenda não armazenada' } },
  }), false);
  assert.equal(await service.captureMessage(createTextMessage('valid', 'Guardar')), true);
  assert.equal(service.getCacheSize(), 1);
});

test('ignora edições feitas pelo próprio Tico e não envia avisos quando o filtro já foi desligado', async () => {
  let enabled = true;
  const service = createAntiEditService({
    getGroupConfig: async () => ({ antiEditAtivo: enabled }),
    logger: { warn() {}, error() {} },
  });
  const socket = createSocket();

  await service.captureMessage(createTextMessage('bot-edit', 'Texto inicial'));
  await service.handleMessagesUpdate(socket, [
    createEditUpdate('bot-edit', 'Texto editado pelo Tico', { fromMe: true }),
  ]);
  assert.equal(socket.sent.length, 0);
  assert.equal(service.getCacheSize(), 0);

  await service.captureMessage(createTextMessage('disabled-before-edit', 'Texto inicial'));
  enabled = false;
  await service.handleMessagesUpdate(socket, [
    createEditUpdate('disabled-before-edit', 'Texto alterado'),
  ]);
  assert.equal(socket.sent.length, 0);
  assert.equal(service.getCacheSize(), 0);
});

test('não captura histórico, ignora edições sem texto e limpa apenas o cache do grupo indicado', async () => {
  const service = createAntiEditService({
    getGroupConfig: async () => ({ antiEditAtivo: true }),
    logger: { warn() {}, error() {} },
  });
  const socket = createSocket();
  service.register(socket);
  const listener = socket.ev.listeners('messages.upsert')[0];

  await listener({
    type: 'append',
    messages: [createTextMessage('history', 'Mensagem antiga')],
  });
  await listener({
    type: 'notify',
    messages: [
      createTextMessage('empty', '   '),
      { ...createTextMessage('view-once', ''), message: { viewOnceMessage: { message: { conversation: 'privado' } } } },
    ],
  });
  assert.equal(service.getCacheSize(), 0);

  await service.captureMessage(createTextMessage('first-group', 'Primeiro grupo'));
  await service.captureMessage(createTextMessage('second-group', 'Segundo grupo', {
    key: { remoteJid: '120363000000000001@g.us' },
  }));
  assert.equal(service.getCacheSize(), 2);
  assert.equal(service.clearGroup(GROUP), 1);
  assert.equal(service.getCacheSize(), 1);

  const secondGroupUpdate = createEditUpdate('second-group', '', {
    groupJid: '120363000000000001@g.us',
    message: { imageMessage: { caption: 'não é texto' } },
  });
  await service.handleMessagesUpdate(socket, [secondGroupUpdate]);
  assert.equal(socket.sent.length, 0);
  assert.equal(service.getCacheSize(), 1);
});

test('expira entradas pelo TTL e aplica limites por grupo e no total', async () => {
  let currentTime = 1_000;
  const service = createAntiEditService({
    getGroupConfig: async () => ({ antiEditAtivo: true }),
    now: () => currentTime,
    ttlMs: ANTI_EDIT_TTL_MS,
    maxPerGroup: 2,
    maxTotal: 3,
    logger: { warn() {}, error() {} },
  });

  await service.captureMessage(createTextMessage('old', 'Expira'));
  currentTime += ANTI_EDIT_TTL_MS + 1;
  await service.handleMessagesUpdate(createSocket(), [createEditUpdate('old', 'Editada')]);
  assert.equal(service.getCacheSize(), 0);

  await service.captureMessage(createTextMessage('one', 'Primeira'));
  await service.captureMessage(createTextMessage('two', 'Segunda'));
  await service.captureMessage(createTextMessage('three', 'Terceira'));
  assert.equal(service.getCacheSize(), 2);

  const socket = createSocket();
  await service.handleMessagesUpdate(socket, [
    createEditUpdate('one', 'Antiga'),
    createEditUpdate('three', 'Alterada'),
  ]);
  assert.equal(socket.sent.length, 1);
  assert.match(socket.sent[0].payload.text, /Terceira/u);
  assert.match(socket.sent[0].payload.text, /Alterada/u);
});


test('deduplica a mesma edição recebida simultaneamente pelos sockets Admin e Sentinela', async () => {
  const service = createAntiEditService({
    getGroupConfig: async () => {
      await new Promise(resolve => setImmediate(resolve));
      return { antiEditAtivo: true };
    },
    logger: { warn() {}, error() {} },
  });
  const socket = createSocket();
  await service.captureMessage(createTextMessage('cross-session-edit', 'Texto original'));
  const update = createEditUpdate('cross-session-edit', 'Texto editado');

  await Promise.all([
    service.handleMessagesUpdate(socket, [update]),
    service.handleMessagesUpdate(socket, [update]),
  ]);

  assert.equal(socket.sent.length, 1);
  assert.match(socket.sent[0].payload.text, /Texto original/u);
  assert.match(socket.sent[0].payload.text, /Texto editado/u);
});
