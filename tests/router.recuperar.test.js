'use strict';
require('./helpers/group-moderation-store').install();

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('./helpers/texto-formatado');
const router = require('../src/router');
const { Subscription } = require('../src/models/billing/TicoBilling');
const Usuario = require('../src/models/Usuario');
const GrupoConfig = require('../src/models/GrupoConfig');
const { invalidateGroupAccessCache } = require('../src/services/tico-group-access-policy');

test('/recuperar em grupo orienta a pessoa a usar o privado e não gera OTP', async () => {
  const originalSubscriptionFindOne = Subscription.findOne;
  const originalUserFindOne = Usuario.findOne;
  const originalGroupConfigFindOne = GrupoConfig.findOne;
  const sent = [];
  const group = '120363000000000901@g.us';
  const sender = '5511990000001@s.whatsapp.net';
  const sock = {
    sendMessage: async (...args) => {
      sent.push(args);
      return {};
    },
  };

  let subscriptionLookups = 0;
  Subscription.findOne = async () => {
    subscriptionLookups += 1;
    return null;
  };
  Usuario.findOne = () => ({
    select() { return this; },
    lean: async () => null,
  });
  GrupoConfig.findOne = () => ({
    select() { return this; },
    lean: async () => null,
  });

  try {
    invalidateGroupAccessCache(group);
    await router.handleMessage(sock, {
      key: {
        remoteJid: group,
        participant: sender,
        fromMe: false,
        id: 'recover-group-test-01',
      },
      message: { conversation: '/recuperar' },
      pushName: 'Teste',
    });

    assert.equal(sent.length, 1, 'o Tico deve enviar apenas o aviso no grupo');
    assert.equal(subscriptionLookups, 0, 'a orientação deve acontecer antes do bloqueio geral dos grupos gratuitos');
    assert.equal(sent[0][0], group, 'o aviso deve permanecer no grupo');
    assert.match(juntarContinuacoesVisuais(sent[0][1].text), /por segurança/i);
    assert.match(juntarContinuacoesVisuais(sent[0][1].text), /conversa privada com o Tico/i);
    assert.match(juntarContinuacoesVisuais(sent[0][1].text), /não pode ser usado em grupos/i);
  } finally {
    Subscription.findOne = originalSubscriptionFindOne;
    Usuario.findOne = originalUserFindOne;
    GrupoConfig.findOne = originalGroupConfigFindOne;
    invalidateGroupAccessCache(group);
  }
});
