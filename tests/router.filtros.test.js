'use strict';
require('./helpers/group-moderation-store').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../src/router');
const grupoHandler = require('../src/handlers/grupo');

test('!filtros é encaminhado ao painel e !statsgrupo deixa de ser o comando', async () => {
  const original = grupoHandler.handleFiltros;
  const calls = [];
  const sender = '5511999999999@s.whatsapp.net';
  const sock = { async sendMessage() {} };

  grupoHandler.handleFiltros = async (...args) => { calls.push(args); };
  try {
    await router.handleMessage(sock, {
      key: { remoteJid: sender, fromMe: false, id: 'FILTROS-1' },
      message: { conversation: '!filtros' },
      pushName: 'Teste',
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0][2], sender);

    await router.handleMessage(sock, {
      key: { remoteJid: sender, fromMe: false, id: 'FILTROS-2' },
      message: { conversation: '!statsgrupo' },
      pushName: 'Teste',
    });

    assert.equal(calls.length, 1);
  } finally {
    grupoHandler.handleFiltros = original;
  }
});
