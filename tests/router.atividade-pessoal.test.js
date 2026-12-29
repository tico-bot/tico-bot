'use strict';
require('./helpers/group-moderation-store').install();

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const router = require('../src/router');
const grupoHandler = require('../src/handlers/grupo');
const atividadeSemanalHandler = require('../src/handlers/grupo/atividade-semanal');
const GrupoConfig = require('../src/models/GrupoConfig');
const Usuario = require('../src/models/Usuario');
const { Subscription } = require('../src/models/billing/TicoBilling');
const { groupActivityCount, groupCmdCount, cmdCount } = require('../src/utils/persistence');

test('!/atividade simples encaminha para consulta pessoal usando mapa unificado', async () => {
  const originalPersonal = grupoHandler.handleMinhaAtividade;
  const originalConfigFindOne = GrupoConfig.findOne;
  const originalUserFindOne = Usuario.findOne;
  const originalSubscriptionFindOne = Subscription.findOne;
  const calls = [];
  const group = '120363000000000203@g.us';
  const sender = '5511999999993@s.whatsapp.net';
  const key = group + '|' + sender;
  const previousActivity = groupActivityCount.get(key);
  const previousGroupCommands = groupCmdCount.get(key);
  const previousCommands = cmdCount.get(sender);

  GrupoConfig.findOne = () => ({ select() { return this; }, lean: async () => null });
  Usuario.findOne = () => ({ select() { return this; }, lean: async () => null });
  Subscription.findOne = () => ({ lean: async () => ({
    plan: 'basic',
    status: 'active',
    expiresAt: new Date(Date.now() + 60_000),
  }) });
  grupoHandler.handleMinhaAtividade = async (...args) => { calls.push(args); };

  try {
    await router.handleMessage({ sendMessage: async () => ({}) }, {
      key: {
        remoteJid: group,
        participant: sender,
        fromMe: false,
        id: 'activity-personal-' + randomUUID(),
      },
      message: { conversation: '!atividade' },
      pushName: 'Teste',
    });
  } finally {
    grupoHandler.handleMinhaAtividade = originalPersonal;
    GrupoConfig.findOne = originalConfigFindOne;
    Usuario.findOne = originalUserFindOne;
    Subscription.findOne = originalSubscriptionFindOne;
    if (previousActivity === undefined) groupActivityCount.delete(key);
    else groupActivityCount.set(key, previousActivity);
    if (previousGroupCommands === undefined) groupCmdCount.delete(key);
    else groupCmdCount.set(key, previousGroupCommands);
    if (previousCommands === undefined) cmdCount.delete(sender);
    else cmdCount.set(sender, previousCommands);
  }

  assert.equal(calls.length, 1);
  assert.equal(calls[0][2], group);
  assert.equal(calls[0][3], groupActivityCount);
  assert.equal(calls[0][4], sender);
  assert.deepEqual(calls[0][5], []);
});

test('!atividade semanal preserva a consulta antiga da atividade semanal', async () => {
  const originalWeekly = atividadeSemanalHandler.handleAtividade;
  const originalConfigFindOne = GrupoConfig.findOne;
  const originalUserFindOne = Usuario.findOne;
  const originalSubscriptionFindOne = Subscription.findOne;
  const calls = [];
  const group = '120363000000000204@g.us';
  const sender = '5511999999994@s.whatsapp.net';
  const key = group + '|' + sender;
  const previousActivity = groupActivityCount.get(key);
  const previousGroupCommands = groupCmdCount.get(key);
  const previousCommands = cmdCount.get(sender);

  GrupoConfig.findOne = () => ({ select() { return this; }, lean: async () => null });
  Usuario.findOne = () => ({ select() { return this; }, lean: async () => null });
  Subscription.findOne = () => ({ lean: async () => ({
    plan: 'basic',
    status: 'active',
    expiresAt: new Date(Date.now() + 60_000),
  }) });
  atividadeSemanalHandler.handleAtividade = async (...args) => { calls.push(args); };

  try {
    await router.handleMessage({ sendMessage: async () => ({}) }, {
      key: {
        remoteJid: group,
        participant: sender,
        fromMe: false,
        id: 'activity-weekly-' + randomUUID(),
      },
      message: { conversation: '!atividade semanal' },
      pushName: 'Teste',
    });
  } finally {
    atividadeSemanalHandler.handleAtividade = originalWeekly;
    GrupoConfig.findOne = originalConfigFindOne;
    Usuario.findOne = originalUserFindOne;
    Subscription.findOne = originalSubscriptionFindOne;
    if (previousActivity === undefined) groupActivityCount.delete(key);
    else groupActivityCount.set(key, previousActivity);
    if (previousGroupCommands === undefined) groupCmdCount.delete(key);
    else groupCmdCount.set(key, previousGroupCommands);
    if (previousCommands === undefined) cmdCount.delete(sender);
    else cmdCount.set(sender, previousCommands);
  }

  assert.equal(calls.length, 1);
  assert.equal(calls[0][2], group);
  assert.equal(calls[0][4], 'semanal');
});
