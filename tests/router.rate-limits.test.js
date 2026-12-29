'use strict';
require('./helpers/group-moderation-store').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const GrupoConfig = require('../src/models/GrupoConfig');
const grupoHandler = require('../src/handlers/grupo');
const router = require('../src/router');
const Usuario = require('../src/models/Usuario');
const antiFloodPolicy = require('../src/utils/anti-flood-policy');
const atividadeSemanalHandler = require('../src/handlers/grupo/atividade-semanal');
const { clearBotAccessCache } = require('../src/utils/bot-access-policy');

const group = '120363000000000000@g.us';
const member = '5511999999999@s.whatsapp.net';
const originals = {
  usuarioFindOne: Usuario.findOne,
  findOne: GrupoConfig.findOne,
  verificarSlowMode: grupoHandler.verificarSlowMode,
  verificarAntiFlood: grupoHandler.verificarAntiFlood,
  reivindicarAcaoAntiFlood: grupoHandler.reivindicarAcaoAntiFlood,
  isAdmin: grupoHandler.isAdmin,
  processarMensagemAtividade: atividadeSemanalHandler.processarMensagemAtividade,
};

let config;
let sent;
let removed;
let slowAllowed;
let floodDetected;
let actionClaimed;
let floodChecks;
let slowChecks;
let weeklyCalls;

function createMessage() {
  return {
    key: {
      id: randomUUID(),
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
    async groupMetadata() {
      return { participants: [{ id: member, admin: null, notify: 'Membro' }] };
    },
    async groupParticipantsUpdate(_jid, participants, action) {
      removed.push({ participants, action });
      return removalResponse;
    },
  };
}

test.beforeEach(async () => {
  config = { botAtivo: true, xpAtivo: false, antiLink: false, antiFloodAtivo: true };
  antiFloodPolicy.limpar(group, member);
  sent = [];
  removed = [];
  slowAllowed = true;
  floodDetected = true;
  actionClaimed = true;
  floodChecks = 0;
  slowChecks = 0;
  weeklyCalls = [];

  Usuario.findOne = () => ({ select() { return this; }, lean: async () => null });
  clearBotAccessCache();
  GrupoConfig.findOne = () => ({ select() { return this; }, lean: async () => config });
  grupoHandler.verificarSlowMode = async () => {
    slowChecks += 1;
    return slowAllowed;
  };
  grupoHandler.verificarAntiFlood = async () => {
    floodChecks += 1;
    return floodDetected;
  };
  grupoHandler.reivindicarAcaoAntiFlood = async () => actionClaimed;
  grupoHandler.isAdmin = async () => false;
  router.invalidateGrupoConfigCache(group);
});

test.after(() => {
  Usuario.findOne = originals.usuarioFindOne;
  clearBotAccessCache();
  GrupoConfig.findOne = originals.findOne;
  grupoHandler.verificarSlowMode = originals.verificarSlowMode;
  grupoHandler.verificarAntiFlood = originals.verificarAntiFlood;
  grupoHandler.reivindicarAcaoAntiFlood = originals.reivindicarAcaoAntiFlood;
  grupoHandler.isAdmin = originals.isAdmin;
  atividadeSemanalHandler.processarMensagemAtividade = originals.processarMensagemAtividade;
  antiFloodPolicy.limpar(group, member);
  router.invalidateGrupoConfigCache(group);
});

function prepararRemocaoNaProximaMensagem() {
  antiFloodPolicy.registrarViolacao(group, member);
  antiFloodPolicy.registrarViolacao(group, member);
  for (let tentativa = 1; tentativa < antiFloodPolicy.TENTATIVAS_MAXIMAS_DURANTE_RESTRICAO; tentativa += 1) {
    const estado = antiFloodPolicy.verificarRestricao(group, member);
    assert.equal(estado.ativo, true);
    assert.equal(estado.remover, false);
  }
}

test('roteador só anuncia a remoção por Anti-Flood quando o WhatsApp confirma status 200', async () => {
  prepararRemocaoNaProximaMensagem();
  const sock = createSocket([{ jid: member, status: '200' }]);
  await router.handleMessage(sock, createMessage());

  assert.equal(removed.length, 1);
  assert.deepEqual(removed[0], { participants: [member], action: 'remove' });
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /PARTICIPANTE REMOVIDO/);
});

test('roteador não anuncia remoção quando o WhatsApp devolve status 403', async () => {
  prepararRemocaoNaProximaMensagem();
  const sock = createSocket([{ jid: member, status: '403' }]);
  await router.handleMessage(sock, createMessage());

  assert.equal(removed.length, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /WhatsApp não confirmou a remoção/);
  assert.doesNotMatch(sent[0].text, /PARTICIPANTE REMOVIDO/);
});

test('roteador não considera remoção concluída sem resposta do WhatsApp', async () => {
  prepararRemocaoNaProximaMensagem();
  const sock = createSocket(undefined);
  await router.handleMessage(sock, createMessage());

  assert.equal(removed.length, 1);
  assert.match(sent[0].text, /WhatsApp não confirmou a remoção/);
});

test('eventos excedentes não repetem a tentativa de remoção durante o cooldown', async () => {
  actionClaimed = false;
  const sock = createSocket([{ jid: member, status: 200 }]);
  const msg = createMessage();
  await router.handleMessage(sock, msg);

  assert.equal(removed.length, 0);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].delete, msg.key);
});

test('Slow Mode bloqueia a mensagem antes de consultar o Anti-Flood', async () => {
  slowAllowed = false;
  const sock = createSocket([{ jid: member, status: 200 }]);
  await router.handleMessage(sock, createMessage());

  assert.equal(floodChecks, 0);
  assert.equal(removed.length, 0);
  assert.equal(sent.length, 0);
});

test('roteador ignora qualquer mensagem de um número bloqueado para usar o bot', async () => {
  Usuario.findOne = () => ({
    select() { return this; },
    lean: async () => ({ idWhatsApp: member, botBloqueado: true }),
  });
  clearBotAccessCache();

  await router.handleMessage(createSocket(undefined), createMessage());

  assert.equal(sent.length, 0, 'o bot não deve responder ao número bloqueado');
  assert.equal(removed.length, 0, 'o bloqueio não deve remover a pessoa do grupo');
  assert.equal(floodChecks, 0, 'o bloqueio precisa ocorrer antes das rotinas de grupo');
});


test('com /bot off, Slow Mode continua a bloquear mensagens de membros', async () => {
  config = {
    botAtivo: false,
    xpAtivo: false,
    antiLink: false,
    antiFloodAtivo: true,
    atividadeSemanalAtiva: false,
  };
  slowAllowed = false;
  router.invalidateGrupoConfigCache(group);

  await router.handleMessage(createSocket(undefined), createMessage());

  assert.equal(sent.length, 0);
  assert.equal(removed.length, 0);
  assert.equal(floodChecks, 0, 'Slow Mode bloqueia antes da avaliação do Anti-Flood');
});

test('com /bot off, Slow Mode é verificado antes do Anti-Link e não é interrompido por ele', async () => {
  config = {
    botAtivo: false,
    xpAtivo: false,
    antiLink: true,
    antiLinkMode: 'del',
    antiLinkGp: false,
    antiFloodAtivo: true,
    atividadeSemanalAtiva: false,
    linksPermitidos: [],
  };
  slowAllowed = false;
  router.invalidateGrupoConfigCache(group);

  const msg = createMessage();
  msg.message = {
    conversation: 'Acesse https://site-malicioso.example/oferta',
  };

  await router.handleMessage(createSocket(undefined), msg);

  assert.equal(slowChecks, 1, 'Slow Mode deve executar antes da moderação de links');
  assert.equal(sent.length, 0, 'a mensagem é bloqueada pelo Slow Mode antes de ser processada pelo Anti-Link');
  assert.equal(floodChecks, 0, 'Slow Mode bloqueia antes do Anti-Flood');
});

test('com /bot off, Anti-Flood genérico continua activo quando configurado', async () => {
  config = {
    botAtivo: false,
    xpAtivo: false,
    antiLink: false,
    antiFloodAtivo: true,
    atividadeSemanalAtiva: false,
  };
  floodDetected = true;
  actionClaimed = true;
  router.invalidateGrupoConfigCache(group);

  await router.handleMessage(createSocket(undefined), createMessage());

  assert.equal(floodChecks, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /AVISO DE ANTI-FLOOD/);
});

test('Atividade Semanal mantem o Anti-Flood integrado mesmo com o motor generico desligado', async () => {
  config = {
    botAtivo: false,
    xpAtivo: false,
    antiLink: false,
    antiFloodAtivo: false,
    atividadeSemanalAtiva: true,
  };
  atividadeSemanalHandler.processarMensagemAtividade = async args => {
    weeklyCalls.push(args);
    return { violacao: true, motivo: 'volume' };
  };
  router.invalidateGrupoConfigCache(group);

  await router.handleMessage(createSocket(undefined), createMessage());

  assert.equal(weeklyCalls.length, 1);
  assert.equal(weeklyCalls[0].enabled, true);
  assert.equal(floodChecks, 0, 'o motor integrado nao deve executar o motor generico');
  assert.equal(sent.length, 0);
});

test('Atividade Semanal substitui o Anti-Flood genérico quando ambos estão activos', async () => {
  config = {
    botAtivo: true,
    xpAtivo: false,
    antiLink: false,
    antiFloodAtivo: true,
    atividadeSemanalAtiva: true,
  };
  atividadeSemanalHandler.processarMensagemAtividade = async args => {
    weeklyCalls.push(args);
    return { violacao: true, contabilizada: false };
  };
  floodDetected = true;
  router.invalidateGrupoConfigCache(group);

  await router.handleMessage(createSocket(undefined), createMessage());

  assert.equal(weeklyCalls.length, 1);
  assert.equal(floodChecks, 0, 'não deve executar o motor genérico em paralelo');
  assert.equal(sent.length, 0);
});
