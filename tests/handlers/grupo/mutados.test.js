'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const identity = require('../../../src/utils/identity');
const originalResolveDisplayName = identity.resolveDisplayName;
identity.resolveDisplayName = async (_jid, _sock, _names, options = {}) =>
  options.preferredName || 'Participante';

const {
  muteUser,
  unmuteUser,
  invalidateGroupMetadataCached,
} = require('../../../src/handlers/grupo/helpers');
const antiFlood = require('../../../src/services/tico-security').antiFlood;
const { handleMutados } = require('../../../src/handlers/grupo/moderacao');

const group = '120363000000000066@g.us';
const admin = '5511666666666@s.whatsapp.net';
const manualUser = '5511666666667@s.whatsapp.net';
const restrictedUser = '5511666666668@s.whatsapp.net';

test('!mutados lista mutes manuais e restrições Anti-Flood ativas por grupo', async () => {
  const messages = [];
  const participants = [
    { id: admin, admin: 'admin', notify: 'Admin' },
    { id: manualUser, admin: null, notify: 'Mute Manual' },
    { id: restrictedUser, admin: null, notify: 'Anti-Flood' },
  ];
  const sock = {
    async groupMetadata() {
      return { participants };
    },
    async sendMessage(_jid, payload) {
      messages.push(payload);
      return {};
    },
  };
  const msg = { key: { remoteJid: group, participant: admin }, message: { conversation: '!mutados' } };

  muteUser(group, manualUser);
  antiFlood.limparGrupo(group);
  antiFlood.registrarViolacao(group, restrictedUser, []);
  antiFlood.registrarViolacao(group, restrictedUser, []);

  try {
    invalidateGroupMetadataCached(group);
    await handleMutados(sock, msg, group, {});

    assert.equal(messages.length, 1);
    const linhasCabecalho = messages[0].text.split(/\r?\n/u);
    assert.match(linhasCabecalho[0] || '', /^┏┉{3,}.*┓$/u);
    assert.equal(linhasCabecalho[1], '┋✦ 🔇 PARTICIPANTES MUTADOS ✦');
    assert.match(linhasCabecalho[2] || '', /^┗┉{3,}.*┛$/u);
    assert.match(linhasCabecalho.at(-1) || '', /^┋━+$/u);
    assert.match(messages[0].text, /PARTICIPANTES MUTADOS/);
    assert.match(messages[0].text, /Mute manual/);
    assert.match(messages[0].text, /Anti-Flood/);
    assert.match(messages[0].text.replace(/┋/gu, ' ').replace(/\s+/gu, ' '), /Total de participantes mutados: \*2\*/);
    assert.deepEqual(messages[0].mentions?.sort(), [manualUser, restrictedUser].sort());
  } finally {
    unmuteUser(group, manualUser);
    antiFlood.limparGrupo(group);
    invalidateGroupMetadataCached(group);
  }
});

test.after(() => {
  identity.resolveDisplayName = originalResolveDisplayName;
});
