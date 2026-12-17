'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Models = require('../../../src/models/games/tico-creatures');
const { criarSistemaEncontros } = require('../../../src/utils/games/tico-creatures/encontros');
const { criarMotorRecompensas } = require('../../../src/utils/games/tico-creatures/recompensas');
const { criarServicoBatalha } = require('../../../src/utils/games/tico-creatures/batalha-service');

const OWNER = '5511999999999@s.whatsapp.net';
const OPPONENT = '5511888888888@s.whatsapp.net';

function validarDestinoIsolado(uri) {
  if (!uri) throw new Error('Defina TICO_CREATURES_TEST_MONGO_URI para executar a integração isolada.');
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error('A URI de integração não é válida.');
  }

  const database = decodeURIComponent(parsed.pathname.replace(/^\//u, ''));
  const allowed = parsed.protocol === 'mongodb:' &&
    parsed.hostname === '127.0.0.1' &&
    parsed.port === '27018' &&
    /^tico_creatures_it_[a-z0-9_]+$/u.test(database) &&
    !parsed.username &&
    !parsed.password &&
    !parsed.search &&
    !parsed.hash;

  if (!allowed) {
    throw new Error(
      'Destino recusado: a integração só permite mongodb://127.0.0.1:27018/tico_creatures_it_<sufixo>, sem credenciais ou parâmetros.'
    );
  }
  return database;
}

const testUri = process.env.TICO_CREATURES_TEST_MONGO_URI;
const databaseName = validarDestinoIsolado(testUri);
mongoose.set('bufferCommands', false);

test.before(async () => {
  await mongoose.connect(testUri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
    maxPoolSize: 8,
  });
  assert.equal(mongoose.connection.name, databaseName);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(Models).map(model => model.init()));
});

test.after(async () => {
  if (mongoose.connection.readyState === 1 &&
      mongoose.connection.name === databaseName &&
      /^tico_creatures_it_[a-z0-9_]+$/u.test(databaseName)) {
    await mongoose.connection.dropDatabase();
  }
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
});

function id(prefix) {
  return prefix + '-' + new mongoose.Types.ObjectId().toString();
}

function criaturaDados(overrides = {}) {
  return {
    creatureId: id('creature'),
    speciesId: 'tc_chama_cendril',
    ownerKey: OWNER,
    groupId: 'integration-creatures@g.us',
    acquisitionMethod: 'CAPTURE',
    ...overrides,
  };
}

function encontroDados(overrides = {}) {
  const now = new Date('2026-12-16T18:00:00.000Z');
  return {
    encounterId: id('encounter'),
    groupId: 'integration-encounters@g.us',
    habitatId: 'campos-de-braseiro',
    speciesId: 'tc_chama_cendril',
    status: 'ACTIVE',
    activeSlot: true,
    encounteredAt: now,
    expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
    attemptCount: 0,
    attemptedOwnerKeys: [],
    attempts: [],
    ...overrides,
  };
}

function tecnicaBasica() {
  return {
    moveId: 'tc_impacto_basico',
    name: 'Impacto Básico',
    affinity: 'Neutra',
    category: 'OFFENSIVE',
    power: 20,
    priority: 0,
    cooldownTurns: 0,
    cooldownRemaining: 0,
    effectType: null,
    effectDuration: 0,
    effectPower: 0,
  };
}

function combatant(creatureId) {
  return {
    creatureId,
    speciesId: 'tc_chama_cendril',
    nickname: null,
    level: 1,
    affinity: 'Chama',
    stats: { vigor: 50, attack: 65, defense: 40, agility: 45 },
    maxVigor: 50,
    vigor: 50,
    defeated: false,
    effects: [],
    techniques: [tecnicaBasica()],
  };
}

test('modelos ligam-se ao MongoDB isolado e criam os índices declarados', async () => {
  const expected = [
    'tico_creatures',
    'tico_creature_collections',
    'tico_creature_encounters',
    'tico_creature_training_sessions',
    'tico_creature_reward_ledger',
    'tico_creature_battles',
  ];
  const names = Object.values(Models).map(model => model.collection.name).sort();
  assert.deepEqual(names, expected.sort());

  for (const model of Object.values(Models)) {
    const indexes = await model.collection.indexes();
    assert.ok(indexes.some(index => index.name === '_id_'));
    assert.ok(indexes.length >= 2, model.collection.name + ' não criou os índices esperados.');
  }

  const encounterIndexes = await Models.CreatureEncounter.collection.indexes();
  assert.ok(encounterIndexes.some(index => index.name === 'one_open_tico_creature_encounter_per_group'));
  const rewardIndexes = await Models.CreatureRewardLedger.collection.indexes();
  assert.ok(rewardIndexes.some(index => index.name === 'one_reward_per_source_target_type'));
  assert.ok(rewardIndexes.some(index => index.name === 'training_daily_claim_slots'));
  const battleIndexes = await Models.CreatureBattle.collection.indexes();
  assert.ok(battleIndexes.some(index => index.name === 'one_active_battle_per_participant_and_group'));
  assert.ok(battleIndexes.some(index => index.name === 'unique_battle_request_per_challenger'));
});

test('Creature e CreatureCollection persistem e respeitam a unicidade por jogador/grupo', async () => {
  const creature = await Models.Creature.create(criaturaDados({ nickname: 'Teste Integrado' }));
  const loaded = await Models.Creature.findOne({ creatureId: creature.creatureId }).lean();
  assert.equal(loaded.ownerKey, OWNER);
  assert.equal(loaded.level, 1);

  await Models.CreatureCollection.create({
    ownerKey: OWNER,
    groupId: creature.groupId,
    teamCreatureIds: [creature.creatureId],
    companionCreatureId: creature.creatureId,
  });

  await assert.rejects(
    Models.CreatureCollection.create({
      ownerKey: OWNER,
      groupId: creature.groupId,
      teamCreatureIds: [],
    }),
    error => error?.code === 11000
  );
});

test('índices parciais impedem encontros e treinos activos duplicados', async () => {
  const encounter = await Models.CreatureEncounter.create(encontroDados());
  await assert.rejects(
    Models.CreatureEncounter.create(encontroDados({ encounterId: id('encounter-duplicate') })),
    error => error?.code === 11000
  );
  assert.ok(await Models.CreatureEncounter.findOne({ encounterId: encounter.encounterId }));

  const creature = await Models.Creature.create(criaturaDados());
  const now = new Date('2026-12-16T18:00:00.000Z');
  const session = {
    sessionId: id('training'),
    creatureId: creature.creatureId,
    ownerKey: OWNER,
    groupId: creature.groupId,
    focus: 'equilibrio',
    status: 'RUNNING',
    activeSlot: true,
    startedAt: now,
    completesAt: new Date(now.getTime() + 30 * 60 * 1000),
  };
  await Models.CreatureTrainingSession.create(session);
  await assert.rejects(
    Models.CreatureTrainingSession.create({ ...session, sessionId: id('training-duplicate') }),
    error => error?.code === 11000
  );
});

test('ledger aplica XP uma única vez mesmo com duas tentativas concorrentes', async () => {
  const creature = await Models.Creature.create(criaturaDados());
  const reward = await Models.CreatureRewardLedger.create({
    rewardId: id('reward'),
    sourceType: 'TRAINING',
    sourceId: id('training-source'),
    rewardType: 'CREATURE_XP',
    ownerKey: OWNER,
    groupId: creature.groupId,
    creatureId: creature.creatureId,
    amount: 35,
    periodKey: '2026-12-16',
    periodSlot: 1,
    status: 'PENDING',
    createdAt: new Date('2026-12-16T18:00:00.000Z'),
  });
  const motor = criarMotorRecompensas({
    CreatureModel: Models.Creature,
    RewardModel: Models.CreatureRewardLedger,
    agora: () => new Date('2026-12-16T18:05:00.000Z'),
  });

  const resultados = await Promise.all([
    motor.aplicarRecompensaXp(reward.toObject()),
    motor.aplicarRecompensaXp(reward.toObject()),
  ]);
  const atualizado = await Models.Creature.findOne({ creatureId: creature.creatureId }).lean();
  const ledger = await Models.CreatureRewardLedger.findOne({ rewardId: reward.rewardId }).lean();

  assert.ok(resultados.every(item => item.status === 'APPLIED'));
  assert.equal(atualizado.xp, 35);
  assert.deepEqual(atualizado.xpRewardReceipts, [reward.rewardId]);
  assert.equal(ledger.status, 'APPLIED');
});

test('criação concorrente de encontro deixa apenas uma vaga activa por grupo', async () => {
  let sequence = 0;
  const groupId = 'race-encounters@g.us';
  const sistema = criarSistemaEncontros({
    EncounterModel: Models.CreatureEncounter,
    CreatureModel: Models.Creature,
    agora: () => new Date('2026-12-16T19:00:00.000Z'),
    random: () => 0,
    uuid: () => 'encounter-race-' + (++sequence),
  });

  const resultados = await Promise.all([
    sistema.criarEncontro(groupId),
    sistema.criarEncontro(groupId),
  ]);
  assert.deepEqual(resultados.map(item => item.status).sort(), ['ACTIVE_EXISTS', 'CREATED']);
  assert.equal(await Models.CreatureEncounter.countDocuments({ groupId, activeSlot: true }), 1);
});

test('captura concorrente/idempotente materializa apenas um indivíduo persistente', async () => {
  let sequence = 0;
  const groupId = 'race-capture@g.us';
  const sistema = criarSistemaEncontros({
    EncounterModel: Models.CreatureEncounter,
    CreatureModel: Models.Creature,
    agora: () => new Date('2026-12-16T20:00:00.000Z'),
    random: () => 0,
    uuid: () => 'capture-integration-' + (++sequence),
  });

  const criado = await sistema.criarEncontro(groupId);
  assert.equal(criado.status, 'CREATED');
  const requestId = 'same-message-request';
  await Promise.all([
    sistema.sintonizar({
      encounterId: criado.encounter.encounterId,
      groupId,
      ownerKey: OWNER,
      requestId,
    }),
    sistema.sintonizar({
      encounterId: criado.encounter.encounterId,
      groupId,
      ownerKey: OWNER,
      requestId,
    }),
  ]);

  const final = await Models.CreatureEncounter.findOne({
    encounterId: criado.encounter.encounterId,
  }).lean();
  assert.equal(final.status, 'CAPTURED');
  assert.equal(final.attemptCount, 1);
  assert.equal(await Models.Creature.countDocuments({ encounterId: final.encounterId }), 1);
});

test('batalha real persiste acções com CAS, impede duplicação e recupera após nova leitura', async () => {
  let sequence = 0;
  const groupId = 'integration-battle@g.us';
  const snapshots = {
    prepararEquipe: async ({ ownerKey }) => ({
      status: 'OK',
      team: [combatant(ownerKey === OWNER ? 'battle-creature-owner' : 'battle-creature-opponent')],
    }),
  };
  const service = criarServicoBatalha({
    BattleModel: Models.CreatureBattle,
    snapshots,
    agora: () => new Date('2026-12-16T21:00:00.000Z'),
    uuid: () => 'battle-integration-' + (++sequence),
  });

  const desafio = await service.criarDesafio({
    groupId,
    challengerKey: OWNER,
    opponentKey: OPPONENT,
    requestId: 'integration-challenge',
  });
  assert.equal(desafio.status, 'CREATED');

  const aceite = await service.aceitarDesafio({
    groupId,
    ownerKey: OPPONENT,
    battleId: desafio.battle.battleId,
  });
  assert.equal(aceite.status, 'ACCEPTED');

  const duplicadas = await Promise.all([
    service.submeterAcao({ groupId, ownerKey: OWNER, type: 'MOVE', value: 1 }),
    service.submeterAcao({ groupId, ownerKey: OWNER, type: 'MOVE', value: 1 }),
  ]);
  assert.equal(duplicadas.filter(item => item.status === 'ACTION_RECORDED').length, 1);
  assert.equal(duplicadas.filter(item => item.status === 'ALREADY_SUBMITTED').length, 1);

  const resposta = await service.submeterAcao({
    groupId,
    ownerKey: OPPONENT,
    type: 'GUARD',
  });
  assert.equal(resposta.status, 'TURN_RESOLVED');

  const persistida = await Models.CreatureBattle.findOne({
    battleId: desafio.battle.battleId,
    groupId,
  }).lean();
  assert.equal(persistida.status, 'WAITING_ACTIONS');
  assert.equal(persistida.turnNumber, 2);
  assert.equal(persistida.actions.length, 0);
  assert.equal(persistida.history.length, 1);
  assert.equal(persistida.revision >= 3, true);
});
