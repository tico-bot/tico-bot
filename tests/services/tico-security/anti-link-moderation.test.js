'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { processAntiLinkMessage } = require('../../../src/services/tico-security/anti-link-moderation');

const group = '120363000000000000@g.us';
const member = '5511999999999@s.whatsapp.net';

function createContext(config, text) {
  const actions = [];
  const sock = {
    async sendMessage(_jid, payload) {
      actions.push(payload?.delete ? 'delete' : 'message');
      return {};
    },
    async groupParticipantsUpdate(_jid, participants, action) {
      actions.push(action);
      return participants.map(jid => ({ jid, status: 200 }));
    },
  };
  const msg = {
    key: { remoteJid: group, participant: member, id: 'message-1' },
    message: { conversation: text },
  };
  return {
    actions,
    args: {
      sock,
      msg,
      content: { conversation: text },
      jid: group,
      caption: text,
      senderJid: member,
      senderAlternateJids: [],
      cfgGrupo: config,
      getCachedGrupoConfig: async () => config,
      isAdmin: async () => false,
      getVerifiedGroupParticipant: async () => ({ id: member, notify: 'Membro' }),
      resolveDisplayName: async () => 'Membro',
      contactNames: {},
      isTikTokShopOrInviteLink: () => false,
      isInstagramShopOrInviteLink: () => false,
    },
  };
}

test('Anti-Link aplica del sem advertência nem remoção', async () => {
  const context = createContext({ antiLink: true, antiLinkMode: 'del' }, 'https://site.example/oferta');
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['delete']);
});

test('Anti-Link aplica adv sem apagar nem remover', async () => {
  const context = createContext({ antiLink: true, antiLinkMode: 'adv' }, 'https://site.example/oferta');
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['message']);
});

test('Anti-Link aplica ban e apaga a mensagem', async () => {
  const context = createContext({ antiLink: true, antiLinkMode: 'ban' }, 'https://site.example/oferta');
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['remove', 'delete', 'message']);
});

test('Anti-Link aplica adv del', async () => {
  const context = createContext({ antiLink: true, antiLinkMode: 'adv_del' }, 'https://site.example/oferta');
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['delete', 'message']);
});

test('convites de grupos herdam o Anti-Link antigo enquanto antiLinkGp não for definido', async () => {
  const context = createContext(
    { antiLink: true, antiLinkGp: null, antiLinkGpMode: 'ban' },
    'Entre no grupo: https://chat.whatsapp.com/AbCdEf123456',
  );
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['remove', 'delete', 'message']);
});

test('desativar Anti-Link de Grupos libera convites sem desligar o Anti-Link comum', async () => {
  const context = createContext(
    { antiLink: true, antiLinkGp: false, antiLinkMode: 'ban' },
    'Entre no grupo: https://chat.whatsapp.com/AbCdEf123456',
  );
  assert.equal(await processAntiLinkMessage(context.args), false);
  assert.deepEqual(context.actions, []);
});

test('Anti-Link de Grupos pode funcionar com Anti-Link principal desligado', async () => {
  const context = createContext(
    { antiLink: false, antiLinkGp: true, antiLinkGpMode: 'adv' },
    'Entre no grupo: https://chat.whatsapp.com/AbCdEf123456',
  );
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['message']);
});

test('administradores não recebem consequências automáticas', async () => {
  const context = createContext({ antiLink: true, antiLinkMode: 'ban' }, 'https://site.example/oferta');
  context.args.isAdmin = async () => true;
  assert.equal(await processAntiLinkMessage(context.args), false);
  assert.deepEqual(context.actions, []);
});

test('domínios na lista branca continuam liberados', async () => {
  const context = createContext(
    { antiLink: true, antiLinkMode: 'ban', linksPermitidos: ['example.com'] },
    'https://example.com/pagina',
  );
  assert.equal(await processAntiLinkMessage(context.args), false);
  assert.deepEqual(context.actions, []);
});
