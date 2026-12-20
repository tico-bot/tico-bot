'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../src/models/GrupoConfig');
const Usuario = require('../src/models/Usuario');
const grupoHandler = require('../src/handlers/grupo');
const router = require('../src/router');

const group = '120363000000000000@g.us';
const member = '5511999999999@s.whatsapp.net';
const originals = {
  findOne: GrupoConfig.findOne,
  usuarioFindOne: Usuario.findOne,
  isAdmin: grupoHandler.isAdmin,
};

let currentConfig;
let sentMessages;
let participantRemovals;
let moderationOrder;

function makeMessage(text) {
  return {
    key: { remoteJid: group, participant: member },
    pushName: 'Membro',
    message: { conversation: text },
  };
}

function makeSocket() {
  return {
    getName(jid) { return jid === member ? 'Membro' : null; },
    async groupMetadata() {
      return { participants: [{ id: member, admin: null, notify: 'Membro' }] };
    },
    async sendMessage(_jid, payload) {
      if (payload?.delete) moderationOrder.push('delete');
      sentMessages.push(payload);
      return {};
    },
    async groupParticipantsUpdate(jid, participants, action) {
      if (action === 'remove') moderationOrder.push('remove');
      participantRemovals.push({ jid, participants, action });
      return participants.map(participant => ({ jid: participant, status: 200 }));
    },
  };
}

test.beforeEach(() => {
  currentConfig = { botAtivo: false, antiLink: true, linksPermitidos: [] };
  sentMessages = [];
  participantRemovals = [];
  moderationOrder = [];
  GrupoConfig.findOne = () => ({
    select() { return this; },
    lean: async () => currentConfig,
  });
  Usuario.findOne = () => ({
    select() { return this; },
    lean: async () => null,
  });
  grupoHandler.isAdmin = async () => false;
  router.invalidateGrupoConfigCache(group);
});

test.after(() => {
  GrupoConfig.findOne = originals.findOne;
  Usuario.findOne = originals.usuarioFindOne;
  grupoHandler.isAdmin = originals.isAdmin;
  router.invalidateGrupoConfigCache(group);
});

test('com /bot off, advertência do Anti-Link não interrompe o Anti-Vídeo e as ações são combinadas', async () => {
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'adv',
    antiLinkGp: false,
    antiVideoAtivo: true,
    antiVideoMode: 'del',
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);

  const msg = makeMessage('');
  msg.message = {
    videoMessage: {
      caption: 'Vídeo: https://site-malicioso.example/oferta',
    },
  };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, ['delete']);
  assert.equal(sentMessages.length, 2, 'deve haver uma exclusão e uma única advertência');
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.match(sentMessages[1].text, /Anti-Link/);
  assert.match(sentMessages[1].text, /Anti-Vídeo/);
  assert.equal(participantRemovals.length, 0);
});

test('com /bot off, banimento de um filtro prevalece e as consequências não se repetem', async () => {
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'adv',
    antiLinkGp: false,
    antiVideoAtivo: true,
    antiVideoMode: 'ban',
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);

  const msg = makeMessage('');
  msg.message = {
    videoMessage: {
      caption: 'Vídeo: https://site-malicioso.example/oferta',
    },
  };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, ['remove', 'delete']);
  assert.equal(participantRemovals.length, 1);
  assert.equal(sentMessages.length, 2, 'deve haver apenas uma exclusão e uma mensagem de resultado');
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.match(sentMessages[1].text, /Anti-Link/);
  assert.match(sentMessages[1].text, /Anti-Vídeo/);
  assert.match(sentMessages[1].text, /removido/);
});

test('convite de outro grupo e link externo comum combinam Anti-Link de Grupos e Anti-Link', async () => {
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'del',
    antiLinkGp: true,
    antiLinkGpMode: 'adv',
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);

  const msg = makeMessage(
    'Novo grupo: https://chat.whatsapp.com/Convite123456 e site: https://site-malicioso.example/oferta',
  );

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, ['delete']);
  assert.equal(sentMessages.length, 2, 'deve apagar uma vez e enviar uma advertência combinada');
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.match(sentMessages[1].text, /Anti-Link de Grupos/);
  assert.match(sentMessages[1].text, /Anti-Link/);
  assert.equal(participantRemovals.length, 0);
});


test('com o bot ativo, o fluxo normal também combina Anti-Link e filtros de conteúdo', async () => {
  currentConfig = {
    botAtivo: true,
    antiLink: true,
    antiLinkMode: 'adv',
    antiLinkGp: false,
    antiVideoAtivo: true,
    antiVideoMode: 'del',
    antiFloodAtivo: false,
    slowModeAtivo: false,
    atividadeSemanalAtiva: false,
    xpAtivo: false,
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);

  const msg = makeMessage('');
  msg.message = {
    videoMessage: {
      caption: 'Vídeo: https://site-malicioso.example/oferta',
    },
  };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, ['delete']);
  assert.equal(sentMessages.length, 2);
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.match(sentMessages[1].text, /Anti-Link/);
  assert.match(sentMessages[1].text, /Anti-Vídeo/);
});
