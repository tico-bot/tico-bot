'use strict';

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const router = require('../src/router');
const grupoHandler = require('../src/handlers/grupo');
const GrupoConfig = require('../src/models/GrupoConfig');
const Usuario = require('../src/models/Usuario');
const { Subscription } = require('../src/models/billing/TicoBilling');
const { msgCount, groupMsgCount } = require('../src/utils/persistence');

test('/msg é encaminhado ao handler e permitido em grupos gratuitos', async () => {
  const originalHandler = grupoHandler.handleMinhaContagem;
  const originalConfigFindOne = GrupoConfig.findOne;
  const originalUserFindOne = Usuario.findOne;
  const originalSubscriptionFindOne = Subscription.findOne;
  const calls = [];
  const jid = '120363000000000001@g.us';
  const sender = '5511990000001@s.whatsapp.net';
  const counterKey = jid + '|' + sender;
  const previousCount = groupMsgCount.get(counterKey);
  const previousUserCount = msgCount.get(sender);
  let countAfterCommand = null;

  GrupoConfig.findOne = () => ({ select() { return this; }, lean: async () => null });
  Usuario.findOne = () => ({ select() { return this; }, lean: async () => null });
  Subscription.findOne = () => ({ lean: async () => null });
  grupoHandler.handleMinhaContagem = async (...args) => { calls.push(args); };

  try {
    await router.handleMessage({ sendMessage: async () => ({}) }, {
      key: {
        remoteJid: jid,
        participant: sender,
        fromMe: false,
        id: 'msg-route-' + randomUUID(),
      },
      message: { conversation: '/msg' },
      pushName: 'Felipe',
    });
    countAfterCommand = groupMsgCount.get(counterKey);
  } finally {
    grupoHandler.handleMinhaContagem = originalHandler;
    GrupoConfig.findOne = originalConfigFindOne;
    Usuario.findOne = originalUserFindOne;
    Subscription.findOne = originalSubscriptionFindOne;
    if (previousCount === undefined) groupMsgCount.delete(counterKey);
    else groupMsgCount.set(counterKey, previousCount);
    if (previousUserCount === undefined) msgCount.delete(sender);
    else msgCount.set(sender, previousUserCount);
  }

  assert.equal(calls.length, 1, '/msg não chegou ao handler');
  assert.equal(calls[0][2], jid);
  assert.equal(calls[0][3], groupMsgCount);
  assert.equal(calls[0][4], sender);
  assert.deepEqual(calls[0][5], []);
  assert.equal(calls[0][6], router.contactNames);
  assert.equal(countAfterCommand, (previousCount || 0) + 1, 'a própria mensagem /msg também segue o contador do grupo');
});
