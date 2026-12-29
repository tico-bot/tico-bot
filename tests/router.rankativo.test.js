'use strict';
require('./helpers/group-moderation-store').install();

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const router = require('../src/router');
const grupoHandler = require('../src/handlers/grupo');
const GrupoConfig = require('../src/models/GrupoConfig');
const Usuario = require('../src/models/Usuario');
const CarteiraGrupo = require('../src/models/CarteiraGrupo');
const { Subscription } = require('../src/models/billing/TicoBilling');
const {
  groupActivityCount,
  groupCmdCount,
  cmdCount,
} = require('../src/utils/persistence');

test('!rankativo encaminha o mapa unificado e contabiliza a chamada como comando', async () => {
  const originalRanking = grupoHandler.handleRankingAtividade;
  const originalGroupFindOne = GrupoConfig.findOne;
  const originalUserFindOne = Usuario.findOne;
  const originalUserUpdate = Usuario.findOneAndUpdate;
  const originalIncrement = CarteiraGrupo.incrementarMensagem;
  const persistentMessages = [];
  const originalSubscriptionFindOne = Subscription.findOne;
  const calls = [];
  const jid = '120363000000000006@g.us';
  const sender = '5511990000006@s.whatsapp.net';
  const counterKey = jid + '|' + sender;
  const previousActivity = groupActivityCount.get(counterKey);
  const previousGroupCommands = groupCmdCount.get(counterKey);
  const previousGlobalCommands = cmdCount.get(sender);
  let activityAfter = null;

  GrupoConfig.findOne = () => ({ select() { return this; }, lean: async () => null });
  Usuario.findOne = () => ({ select() { return this; }, lean: async () => null });
  Usuario.findOneAndUpdate = async () => null;
  CarteiraGrupo.incrementarMensagem = async (...args) => { persistentMessages.push(args); return null; };
  Subscription.findOne = () => ({ lean: async () => ({
    plan: 'basic',
    status: 'active',
    expiresAt: new Date(Date.now() + 60_000),
  }) });
  grupoHandler.handleRankingAtividade = async (...args) => { calls.push(args); };

  try {
    await router.handleMessage({ sendMessage: async () => ({}) }, {
      key: {
        remoteJid: jid,
        participant: sender,
        fromMe: false,
        id: 'rankativo-route-' + randomUUID(),
      },
      message: { conversation: '!rankativo' },
      pushName: 'Teste',
    });
    activityAfter = groupActivityCount.get(counterKey);
  } finally {
    grupoHandler.handleRankingAtividade = originalRanking;
    GrupoConfig.findOne = originalGroupFindOne;
    Usuario.findOne = originalUserFindOne;
    Usuario.findOneAndUpdate = originalUserUpdate;
    CarteiraGrupo.incrementarMensagem = originalIncrement;
    Subscription.findOne = originalSubscriptionFindOne;
    if (previousActivity === undefined) groupActivityCount.delete(counterKey);
    else groupActivityCount.set(counterKey, previousActivity);
    if (previousGroupCommands === undefined) groupCmdCount.delete(counterKey);
    else groupCmdCount.set(counterKey, previousGroupCommands);
    if (previousGlobalCommands === undefined) cmdCount.delete(sender);
    else cmdCount.set(sender, previousGlobalCommands);
  }

  assert.equal(calls.length, 1, '!rankativo não chegou ao handler de atividade');
  assert.equal(persistentMessages.length, 1, 'o evento de comando incrementa a mensagem persistida uma única vez');
  assert.deepEqual(persistentMessages[0].slice(0, 2), [sender, jid]);
  assert.equal(calls[0][2], jid);
  assert.equal(calls[0][3], groupActivityCount);
  assert.equal(calls[0][4], router.contactNames);
  assert.equal(
    activityAfter?.commands,
    (previousActivity?.commands || 0) + 1,
    'o comando rankativo deve ser registrado uma vez na categoria comandos',
  );
});
