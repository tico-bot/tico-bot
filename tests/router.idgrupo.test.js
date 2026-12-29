'use strict';
require('./helpers/group-moderation-store').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../src/router');
const grupoHandler = require('../src/handlers/grupo');

test('/idgrupo é encaminhado ao handler de grupo', async () => {
  const original = grupoHandler.handleIdGrupo;
  const calls = [];
  const sock = { async sendMessage() {} };
  const sender = '5511999999999@s.whatsapp.net';

  grupoHandler.handleIdGrupo = async (...args) => { calls.push(args); };
  try {
    await router.handleMessage(sock, {
      key: { remoteJid: sender, fromMe: false },
      message: { conversation: '/idgrupo' },
      pushName: 'Teste',
    });
  } finally {
    grupoHandler.handleIdGrupo = original;
  }

  assert.equal(calls.length, 1);
  assert.equal(calls[0][2], sender);
});
