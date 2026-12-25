'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const antiEditService = require('../../../src/services/tico-security/anti-edit');
const { handleAntiEdit } = require('../../../src/handlers/grupo/anti-edit');

const GROUP = '120363000000000302@g.us';
const ADMIN = '5511999999999@s.whatsapp.net';

async function executarComando(texto, configAtual = {}) {
  const sent = [];
  const updates = [];
  const cache = global._groupMetadataCache || (global._groupMetadataCache = new Map());
  const previousCache = cache.get(GROUP);
  const originalFindOne = GrupoConfig.findOne;
  const originalFindOneAndUpdate = GrupoConfig.findOneAndUpdate;

  GrupoConfig.findOne = () => ({
    lean: async () => configAtual,
  });
  GrupoConfig.findOneAndUpdate = async (...args) => {
    updates.push(args);
    return {};
  };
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
    await handleAntiEdit(sock, msg, { conversation: texto }, GROUP);
    return { sent, updates };
  } finally {
    GrupoConfig.findOne = originalFindOne;
    GrupoConfig.findOneAndUpdate = originalFindOneAndUpdate;
    if (previousCache) cache.set(GROUP, previousCache);
    else cache.delete(GROUP);
  }
}

test('!antiedit sem argumentos apresenta o estado e os controlos', async () => {
  const { sent } = await executarComando('!antiedit', { antiEditAtivo: true });

  assert.equal(sent.length, 1);
  const texto = sent[0][1].text;
  assert.match(texto, /ANTI-EDIT/u);
  assert.match(texto, /Estado: ✅ Activado/u);
  assert.match(texto, /!antiedit on/u);
  assert.match(texto, /!antiedit off/u);
  assert.doesNotMatch(texto, /!antiedit status/u);
});

test('!antiedit on activa a configuração independente do grupo', async () => {
  const { sent, updates } = await executarComando('!antiedit on', { antiEditAtivo: false });

  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0][1], { $set: { antiEditAtivo: true } });
  assert.equal(updates[0][0].idGrupo, GROUP);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /Anti-Edit activado/u);
});

test('!antiedit off desactiva o filtro e limpa o cache temporário do grupo', async () => {
  const originalClearGroup = antiEditService.clearGroup;
  const cleared = [];
  antiEditService.clearGroup = jid => {
    cleared.push(jid);
    return 1;
  };

  try {
    const { sent, updates } = await executarComando('!antiedit off', { antiEditAtivo: true });

    assert.equal(updates.length, 1);
    assert.deepEqual(updates[0][1], { $set: { antiEditAtivo: false } });
    assert.deepEqual(cleared, [GROUP]);
    assert.equal(sent.length, 1);
    assert.match(sent[0][1].text, /Anti-Edit desactivado/u);
    assert.match(sent[0][1].text, /cache temporário/u);
  } finally {
    antiEditService.clearGroup = originalClearGroup;
  }
});

test('!antiedit só pode ser configurado em grupos e por administradores', async () => {
  const sent = [];
  const sock = {
    async groupMetadata() {
      return { participants: [{ id: ADMIN, admin: null }] };
    },
    async sendMessage(...args) {
      sent.push(args);
    },
  };
  const msg = { key: { remoteJid: GROUP, participant: ADMIN }, message: {} };
  await handleAntiEdit(sock, msg, { conversation: '!antiedit' }, GROUP);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /Apenas admins podem usar/u);
});
