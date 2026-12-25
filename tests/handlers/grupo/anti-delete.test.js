'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const { handleAntiDelete } = require('../../../src/handlers/grupo/anti-delete');

const GROUP = '120363000000000301@g.us';
const ADMIN = '5511999999999@s.whatsapp.net';

async function executarComando(texto) {
  const sent = [];
  const cache = global._groupMetadataCache || (global._groupMetadataCache = new Map());
  const previousCache = cache.get(GROUP);
  const originalFindOne = GrupoConfig.findOne;

  GrupoConfig.findOne = () => ({
    lean: async () => ({ antiDeleteAtivo: true }),
  });
  cache.delete(GROUP);

  const sock = {
    async groupMetadata() {
      return { participants: [{ id: ADMIN, admin: 'admin' }] };
    },
    async sendMessage(...args) {
      sent.push(args);
    },
  };
  const msg = {
    key: { remoteJid: GROUP, participant: ADMIN },
    message: {},
  };

  try {
    await handleAntiDelete(sock, msg, { conversation: texto }, GROUP);
    return sent;
  } finally {
    GrupoConfig.findOne = originalFindOne;
    if (previousCache) cache.set(GROUP, previousCache);
    else cache.delete(GROUP);
  }
}

test('!antidelete sem argumentos mostra o estado e as opções de controlo', async () => {
  const sent = await executarComando('!antidelete');

  assert.equal(sent.length, 1);
  const texto = sent[0][1].text;
  assert.match(texto, /ANTI-DELETE/u);
  assert.match(texto, /Estado: ✅ Activado/u);
  assert.match(texto, /!antidelete on/u);
  assert.match(texto, /!antidelete off/u);
  assert.doesNotMatch(texto, /!antidelete status/u);
});

test('!antidelete status deixa de ser uma opção válida', async () => {
  const sent = await executarComando('!antidelete status');

  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /Opção inválida/u);
  assert.doesNotMatch(sent[0][1].text, /!antidelete status/u);
});
