'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { handleLinkGrupo } = require('../../../src/handlers/grupo/info');

test('/linkgrupo sends a detailed invite and identifies the group', async () => {
  const group = '120363000000000201@g.us';
  const admin = '5511999999999@s.whatsapp.net';
  const sent = [];
  const cache = global._groupMetadataCache || (global._groupMetadataCache = new Map());
  const previous = cache.get(group);
  cache.delete(group);
  const sock = {
    async groupMetadata(jid) {
      assert.equal(jid, group);
      return { subject: 'Comunidade Tico', participants: [{ id: admin, admin: 'admin' }] };
    },
    async groupInviteCode(jid) {
      assert.equal(jid, group);
      return 'codigoDeConvite123';
    },
    async sendMessage(...args) { sent.push(args); },
  };
  const msg = { key: { remoteJid: group, participant: admin }, message: {} };

  try {
    await handleLinkGrupo(sock, msg, group);
    assert.equal(sent.length, 1);
    const text = sent[0][1].text;
    assert.match(text, /LINK DE CONVITE.*Comunidade Tico/);
    assert.match(text, /https:\/\/chat\.whatsapp\.com\/codigoDeConvite123/);
    assert.match(text, /Como utilizar/);
    assert.match(text, /Aten/);
    assert.match(text, /redefinir/);
  } finally {
    if (previous) cache.set(group, previous);
    else cache.delete(group);
  }
});

test('/linkgp and /linkgrupo route to the same handler', async () => {
  const router = require('../../../src/router');
  const grupo = require('../../../src/handlers/grupo/index');
  const original = grupo.handleLinkGrupo;
  const calls = [];
  const sock = { async sendMessage() {} };
  const group = '5511999999999@s.whatsapp.net';

  grupo.handleLinkGrupo = async (...args) => { calls.push(args); };
  try {
    for (const command of ['/linkgrupo', '/linkgp']) {
      await router.handleMessage(sock, {
        key: { remoteJid: group, fromMe: false },
        message: { conversation: command },
        pushName: 'Teste',
      });
    }
  } finally {
    grupo.handleLinkGrupo = original;
  }

  assert.equal(calls.length, 2);
  assert.equal(calls[0][2], group);
  assert.equal(calls[1][2], group);
});

test('admin menu lists both command names', () => {
  const menuPath = path.resolve(__dirname, '../../../src/handlers/menus/admin.js');
  const source = fs.readFileSync(menuPath, 'utf8');
  assert.match(source, /linkgrupo/);
  assert.match(source, /linkgp/);
});
