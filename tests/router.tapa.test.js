'use strict';
require('./helpers/group-moderation-store').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../src/router');
const diversaoHandler = require('../src/handlers/diversao');
const GrupoConfig = require('../src/models/GrupoConfig');

test('/tapa é encaminhado ao handler com o contexto da resposta', async () => {
  const original = diversaoHandler.handleTapa;
  const originalFindOne = GrupoConfig.findOne;
  const chamadas = [];
  const group = '120363000000000000@g.us';
  const sender = '5511999999999@s.whatsapp.net';
  const target = '5511888888888@s.whatsapp.net';
  const sock = { sendMessage: async () => ({}) };

  diversaoHandler.handleTapa = async (...args) => chamadas.push(args);
  GrupoConfig.findOne = () => ({ lean: async () => ({ botAtivo: true, antiLink: false }) });
  router.invalidateGrupoConfigCache(group);

  try {
    const msg = {
      key: { remoteJid: group, participant: sender, fromMe: false, id: 'tapa-router-test' },
      message: {
        extendedTextMessage: {
          text: '/tapa',
          contextInfo: {
            participant: target,
            stanzaId: 'mensagem-original',
            quotedMessage: { conversation: 'Mensagem original' },
          },
        },
      },
      pushName: 'Pessoa autora',
    };

    await router.handleMessage(sock, msg);

    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0][1], msg);
    assert.equal(chamadas[0][2].extendedTextMessage.contextInfo.participant, target);
    assert.equal(chamadas[0][3], group);
  } finally {
    diversaoHandler.handleTapa = original;
    GrupoConfig.findOne = originalFindOne;
    router.invalidateGrupoConfigCache(group);
  }
});
