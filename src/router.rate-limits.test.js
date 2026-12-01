'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('./models/GrupoConfig');
const grupoHandler = require('./handlers/grupo');
const router = require('./router');

const group = '120363000000000000@g.us';
const member = '5511999999999@s.whatsapp.net';
const originals = {
  findOne: GrupoConfig.findOne,
  verificarSlowMode: grupoHandler.verificarSlowMode,
  verificarAntiFlood: grupoHandler.verificarAntiFlood,
  reivindicarAcaoAntiFlood: grupoHandler.reivindicarAcaoAntiFlood,
};

let config;
let sent;
let removed;
let nextId;
let slowAllowed;
let floodDetected;
let actionClaimed;
let floodChecks;

function createMessage() {
  nextId += 1;
  return {
    key: {
      id: `rate-limit-test-${nextId}`,
      remoteJid: group,
      participant: member,
      fromMe: false,
    },
    pushName: 'Membro',
    message: { conversation: 'mensagem normal' },
  };
}

function createSocket(removalResponse) {
  return {
    getName: () => 'Membro',
    async sendMessage(_jid, payload) {
      sent.push(payload);
      return {};
    },
    async groupParticipantsUpdate(_jid, participants, action) {
      removed.push({ participants, action });
      return removalResponse;
    },
  };
}

test.beforeEach(() => {
  config = { botAtivo: true, xpAtivo: false, antiLink: false };
  sent = [];
  removed = [];
  slowAllowed = true;
  floodDetected = true;
  actionClaimed = true;
  floodChecks = 0;
  nextId = (nextId || 0) + 1;

  GrupoConfig.findOne = () => ({ lean: async () => config });
  grupoHandler.verificarSlowMode = async () => slowAllowed;
  grupoHandler.verificarAntiFlood = async () => {
    floodChecks += 1;
    return floodDetected;
  };
  grupoHandler.reivindicarAcaoAntiFlood = async () => actionClaimed;
  router.invalidateGrupoConfigCache(group);
});

test.after(() => {
  GrupoConfig.findOne = originals.findOne;
  grupoHandler.verificarSlowMode = originals.verificarSlowMode;
  grupoHandler.verificarAntiFlood = originals.verificarAntiFlood;
  grupoHandler.reivindicarAcaoAntiFlood = originals.reivindicarAcaoAntiFlood;
  router.invalidateGrupoConfigCache(group);
});

test('roteador só anuncia a remoção por Anti-Flood quando o WhatsApp confirma status 200', async () => {
  const sock = createSocket([{ jid: member, status: '200' }]);
  await router.handleMessage(sock, createMessage());

  assert.equal(removed.length, 1);
  assert.deepEqual(removed[0], { participants: [member], action: 'remove' });
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /PARTICIPANTE REMOVIDO/);
});

test('roteador não anuncia remoção quando o WhatsApp devolve status 403', async () => {
  const sock = createSocket([{ jid: member, status: '403' }]);
  await router.handleMessage(sock, createMessage());

  assert.equal(removed.length, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /REMOÇÃO NÃO CONFIRMADA/);
  assert.doesNotMatch(sent[0].text, /PARTICIPANTE REMOVIDO/);
});

test('roteador não considera remoção concluída sem resposta do WhatsApp', async () => {
  const sock = createSocket(undefined);
  await router.handleMessage(sock, createMessage());

  assert.equal(removed.length, 1);
  assert.match(sent[0].text, /sem confirmação do WhatsApp/);
});

test('eventos excedentes não repetem a tentativa de remoção durante o cooldown', async () => {
  actionClaimed = false;
  const sock = createSocket([{ jid: member, status: 200 }]);
  await router.handleMessage(sock, createMessage());

  assert.equal(removed.length, 0);
  assert.equal(sent.length, 0);
});

test('Slow Mode bloqueia a mensagem antes de consultar o Anti-Flood', async () => {
  slowAllowed = false;
  const sock = createSocket([{ jid: member, status: 200 }]);
  await router.handleMessage(sock, createMessage());

  assert.equal(floodChecks, 0);
  assert.equal(removed.length, 0);
  assert.equal(sent.length, 0);
});
