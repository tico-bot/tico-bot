'use strict';
require('./helpers/group-moderation-store').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../src/router');
const Usuario = require('../src/models/Usuario');
const { clearBotAccessCache } = require('../src/utils/bot-access-policy');
const gifHandler = require('../src/handlers/gif');

test('/gif encaminha vídeos com legenda ao handler de conversão', async () => {
  const original = gifHandler.handleGif;
  const originalUsuarioFindOne = Usuario.findOne;
  Usuario.findOne = () => ({ select() { return this; }, lean: async () => null });
  clearBotAccessCache();
  const chamadas = [];
  const sender = '5511999999999@s.whatsapp.net';
  const sock = { sendMessage: async () => ({}) };
  gifHandler.handleGif = async (...args) => chamadas.push(args);

  try {
    const msg = {
      key: { remoteJid: sender, fromMe: false, id: 'gif-router-test' },
      message: {
        videoMessage: {
          mimetype: 'video/mp4',
          seconds: 5,
          caption: '/GIF',
        },
      },
      pushName: 'Teste',
    };

    await router.handleMessage(sock, msg);

    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0][1], msg);
    assert.equal(chamadas[0][2].videoMessage.caption, '/GIF');
    assert.equal(chamadas[0][3], sender);
  } finally {
    gifHandler.handleGif = original;
    Usuario.findOne = originalUsuarioFindOne;
    clearBotAccessCache();
  }
});
