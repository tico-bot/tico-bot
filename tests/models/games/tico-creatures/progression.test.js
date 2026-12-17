'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Creature = require('../../../../src/models/games/tico-creatures/Creature');
const TrainingSession = require('../../../../src/models/games/tico-creatures/CreatureTrainingSession');
const RewardLedger = require('../../../../src/models/games/tico-creatures/CreatureRewardLedger');

function criarTreino(overrides = {}) {
  const startedAt = new Date('2026-12-16T12:00:00.000Z');
  return new TrainingSession({
    sessionId: 'training-session-1',
    creatureId: 'creature-1',
    ownerKey: '5511999999999@s.whatsapp.net',
    groupId: '12345-67890@g.us',
    focus: 'equilibrio',
    startedAt,
    completesAt: new Date(startedAt.getTime() + 30 * 60 * 1000),
    ...overrides,
  });
}

function criarRecompensa(overrides = {}) {
  return new RewardLedger({
    rewardId: 'reward-hash-1',
    sourceType: 'TRAINING',
    sourceId: 'training-session-1',
    rewardType: 'CREATURE_XP',
    ownerKey: '5511999999999@s.whatsapp.net',
    groupId: '12345-67890@g.us',
    creatureId: 'creature-1',
    amount: 35,
    periodKey: '2026-12-16',
    periodSlot: 1,
    ...overrides,
  });
}

async function validarFalha(documento, caminho) {
  await assert.rejects(
    documento.validate(),
    erro => erro?.name === 'ValidationError' && Boolean(erro.errors?.[caminho]),
    'A validação deve rejeitar o campo ' + caminho
  );
}

test('o modelo de sessão guarda a identidade, o foco e o prazo sem tocar no treino legado', async () => {
  const treino = criarTreino();
  await treino.validate();

  assert.equal(treino.status, 'RUNNING');
  assert.equal(treino.activeSlot, true);
  assert.equal(treino.focus, 'equilibrio');
  assert.equal(treino.completesAt.getTime() - treino.startedAt.getTime(), 30 * 60 * 1000);
  assert.equal(TrainingSession.schema.options.collection, 'tico_creature_training_sessions');
});

test('a sessão de treino só aceita focos definidos e prazo posterior ao início', async () => {
  await validarFalha(criarTreino({ focus: 'sorte' }), 'focus');
  await validarFalha(criarTreino({
    completesAt: new Date('2026-12-16T11:59:59.000Z'),
  }), 'completesAt');
});

test('uma sessão CLAIMED precisa de recibo, data e libertação da vaga', async () => {
  await validarFalha(criarTreino({
    status: 'CLAIMED',
    activeSlot: false,
  }), 'claimedAt');

  const resgatado = criarTreino({
    status: 'CLAIMED',
    activeSlot: false,
    claimedAt: new Date('2026-12-16T12:30:00.000Z'),
    rewardId: 'reward-hash-1',
  });
  await resgatado.validate();
});

test('o índice parcial garante um treino aberto por criatura', () => {
  const index = TrainingSession.schema.indexes().find(([fields, options]) =>
    fields.creatureId === 1 && options.unique === true
  );
  assert.ok(index);
  assert.deepEqual(index[1].partialFilterExpression, { activeSlot: true });
});

test('o ledger persiste origem, beneficiário, período e estado da concessão', async () => {
  const recompensa = criarRecompensa();
  await recompensa.validate();

  assert.equal(recompensa.amount, 35);
  assert.equal(recompensa.status, 'PENDING');
  assert.equal(recompensa.periodSlot, 1);
  assert.equal(RewardLedger.schema.options.collection, 'tico_creature_reward_ledger');
});

test('o ledger rejeita XP inválido, slots fora do limite e tipos desconhecidos', async () => {
  await validarFalha(criarRecompensa({ amount: 0 }), 'amount');
  await validarFalha(criarRecompensa({ amount: 1.5 }), 'amount');
  await validarFalha(criarRecompensa({ periodSlot: 3 }), 'periodSlot');
  await validarFalha(criarRecompensa({ status: 'PAID' }), 'status');
  await validarFalha(criarRecompensa({ rewardType: 'SILVER' }), 'rewardType');
});

test('o ledger declara unicidade por recompensa, origem e slot diário de treino', () => {
  const indexes = RewardLedger.schema.indexes();
  assert.ok(indexes.some(([fields, options]) =>
    fields.rewardId === 1 && options.unique === true
  ));
  assert.ok(indexes.some(([fields, options]) =>
    fields.sourceType === 1 && fields.sourceId === 1 && options.unique === true
  ));
  const slot = indexes.find(([fields, options]) =>
    fields.periodSlot === 1 && options.unique === true
  );
  assert.ok(slot);
  assert.deepEqual(slot[1].partialFilterExpression, { sourceType: 'TRAINING' });
});

test('Creature guarda recibos únicos de XP e revisão para concorrência', async () => {
  const creature = new Creature({
    speciesId: 'tc_chama_cendril',
    ownerKey: '5511999999999@s.whatsapp.net',
    groupId: '12345-67890@g.us',
    xpRewardReceipts: ['reward-a', 'reward-b'],
  });
  await creature.validate();

  assert.deepEqual(creature.xpRewardReceipts, ['reward-a', 'reward-b']);
  assert.equal(creature.progressionRevision, 0);
  await validarFalha(new Creature({
    speciesId: 'tc_chama_cendril',
    ownerKey: '5511999999999@s.whatsapp.net',
    groupId: '12345-67890@g.us',
    xpRewardReceipts: ['same', 'same'],
  }), 'xpRewardReceipts');
});
