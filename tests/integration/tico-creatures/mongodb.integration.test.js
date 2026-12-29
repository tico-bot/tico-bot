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
const { criarComercio } = require('../../../src/utils/games/tico-creatures/comercio');
const Wallet = require('../../../src/models/CarteiraGrupo');
const { resolverCarteiraCompra, transferirGold, alterarGold } = require('../../../src/utils/carteira');
const THIRD = '5511777777777@s.whatsapp.net';
async function marketFixture(overrides = {}) {
  const groupId = id('market') + '@g.us';
  const ctx = { ownerKey: OWNER, groupId };
  await Wallet.init();
  await Wallet.create([OWNER, OPPONENT, THIRD].map(idWhatsApp => ({ idWhatsApp, idGrupo: groupId, gold: 1000 })));
  const creature = await Models.Creature.create(criaturaDados({ ...ctx, nickname: 'Faisca', bond: 20 }));
  await Models.CreatureCollection.create({ ...ctx, teamCreatureIds: [creature.creatureId], companionCreatureId: creature.creatureId });
  const options = {
    isEnabled: () => true, verifyMember: async member => [OWNER, OPPONENT, THIRD].includes(member) ? member : null,
    wallet: (owner, group, opts) => resolverCarteiraCompra(owner, group, { ...opts, resolveIdentityContext: async () => ({ id: owner, aliases: [owner] }) }),
    ...overrides,
  };
  const service = criarComercio(options);
  const args = { creatureId: creature.creatureId, price: 200, requestId: 'offer' };
  const offer = await service.announce(ctx, args);
  return { groupId, ctx, creature, args, offer, options, service, buyer: { ownerKey: OPPONENT, groupId } };
}

test('comercio: dois compradores, saldo e propriedade confirmam juntos uma unica vez', async () => {
  const f = await marketFixture();
  const results = await Promise.allSettled([f.service.settle(f.buyer, f.offer.code), f.service.settle({ ...f.buyer, ownerKey: THIRD }, f.offer.code)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const receipt = await Models.CreatureTrade.findOne({ code: f.offer.code }).lean();
  const row = await Models.Creature.findOne({ creatureId: f.creature.creatureId }).lean();
  assert.equal(row.ownerKey, receipt.buyerKey);
  assert.equal(row.nickname, 'Faisca'); assert.equal(row.bond, 20);
  assert.equal(row.transferHistory.length, 1); assert.equal(row.commerceReservation, null);
  const collection = await Models.CreatureCollection.findOne(f.ctx).lean();
  assert.deepEqual(collection.teamCreatureIds, []); assert.equal(collection.companionCreatureId, null);
  const balances = await Wallet.find({ idGrupo: f.groupId }).lean();
  assert.equal(balances.reduce((sum, w) => sum + w.gold, 0), 3000);
  assert.equal(balances.find(w => w.idWhatsApp === OWNER).gold, 1200);
  assert.equal(balances.find(w => w.idWhatsApp === receipt.buyerKey).gold, 800);
  const restarted = criarComercio(f.options);
  assert.equal((await restarted.settle({ ...f.buyer, ownerKey: receipt.buyerKey }, f.offer.code)).state, 'SETTLED');
  assert.equal((await restarted.announce(f.ctx, f.args)).code, f.offer.code);
  assert.equal((await Wallet.findOne({ idGrupo: f.groupId, idWhatsApp: OWNER })).goldHistory.length, 1);
  assert.equal((await Models.Creature.findOne({ creatureId: row.creatureId })).transferHistory.length, 1);
});

test('comercio: insuficiencia e falha depois do debito revertem todos os documentos', async () => {
  const f = await marketFixture();
  await Wallet.updateOne({ idGrupo: f.groupId, idWhatsApp: OPPONENT }, { $set: { gold: 10 } });
  await assert.rejects(f.service.settle(f.buyer, f.offer.code), { code: 'GOLD_INSUFICIENTE' });
  await Wallet.updateOne({ idGrupo: f.groupId, idWhatsApp: OPPONENT }, { $set: { gold: 1000 } });
  const broken = criarComercio({ ...f.options, transfer: async (from, to, group, price, description, opts) => {
    await alterarGold(from, group, -price, description, { session: opts.session, exactWallet: true });
    throw Error('after-debit');
  } });
  await assert.rejects(broken.settle(f.buyer, f.offer.code), /after-debit/);
  assert.equal((await Wallet.findOne({ idGrupo: f.groupId, idWhatsApp: OPPONENT })).gold, 1000);
  assert.equal((await Wallet.findOne({ idGrupo: f.groupId, idWhatsApp: OWNER })).gold, 1000);
  assert.equal((await Models.Creature.findOne({ creatureId: f.creature.creatureId })).ownerKey, OWNER);
  assert.equal((await Models.CreatureTrade.findOne({ code: f.offer.code })).state, 'OPEN');
  assert.equal((await Models.CreatureCollection.findOne(f.ctx)).companionCreatureId, f.creature.creatureId);
  assert.equal((await f.service.settle(f.buyer, f.offer.code)).state, 'SETTLED');
});

test('comercio: cancelamento concorrente e expiracao liberam reserva sem pagamento parcial', async () => {
  const f = await marketFixture();
  await Promise.allSettled([f.service.settle(f.buyer, f.offer.code), f.service.cancel(f.ctx, f.offer.code)]);
  const receipt = await Models.CreatureTrade.findOne({ code: f.offer.code });
  const sold = receipt.state === 'SETTLED';
  assert.ok(sold || receipt.state === 'CANCELLED');
  assert.equal((await Models.Creature.findOne({ creatureId: f.creature.creatureId })).ownerKey, sold ? OPPONENT : OWNER);
  assert.equal((await Wallet.findOne({ idGrupo: f.groupId, idWhatsApp: OWNER })).gold, sold ? 1200 : 1000);
  const expired = await marketFixture();
  const later = criarComercio({ ...expired.options, now: () => new Date(+new Date(expired.offer.expiresAt) + 1) });
  await assert.rejects(later.settle(expired.buyer, expired.offer.code), { code: 'OFFER_UNAVAILABLE' });
  assert.equal((await later.inspect(expired.ctx, expired.offer.code)).state, 'EXPIRED');
  assert.equal((await Models.Creature.findOne({ creatureId: expired.creature.creatureId })).commerceReservation, null);
});

for (const kind of ['GIFT', 'SWAP']) test('comercio: consentimento e replay de ' + kind, async () => {
  const f = await marketFixture(); await f.service.cancel(f.ctx, f.offer.code);
  const other = await Models.Creature.create(criaturaDados({ ...f.buyer, nickname: 'Brisa' }));
  const args = { creatureId: f.creature.creatureId, kind, recipientKey: OPPONENT, requestedCreatureId: kind === 'SWAP' ? other.creatureId : null, requestId: kind };
  const offer = await f.service.announce(f.ctx, args);
  assert.equal((await Models.Creature.findOne({ creatureId: f.creature.creatureId })).ownerKey, OWNER);
  await assert.rejects(f.service.settle({ ...f.buyer, ownerKey: THIRD }, offer.code), { code: 'NOT_RECIPIENT' });
  await assert.rejects(f.service.inspect({ ...f.buyer, ownerKey: THIRD }, offer.code), { code: 'OFFER_NOT_FOUND' });
  assert.equal((await f.service.settle(f.buyer, offer.code)).state, 'SETTLED');
  assert.equal((await criarComercio(f.options).settle(f.buyer, offer.code)).state, 'SETTLED');
  assert.equal((await Models.Creature.findOne({ creatureId: f.creature.creatureId })).ownerKey, OPPONENT);
  assert.equal((await Models.Creature.findOne({ creatureId: other.creatureId })).ownerKey, kind === 'SWAP' ? OWNER : OPPONENT);
  assert.ok((await Wallet.find({ idGrupo: f.groupId })).every(w => w.gold === 1000));
});

test('comercio: PN/LID usa carteira exata e bloqueia duplicatas legadas', async () => {
  const f = await marketFixture(); const alias = '12345678901@lid';
  await Wallet.updateOne({ idGrupo: f.groupId, idWhatsApp: OPPONENT }, { $set: { idWhatsApp: alias } });
  const service = criarComercio({ ...f.options, wallet: (owner, group, opts) => resolverCarteiraCompra(owner, group, { ...opts,
    resolveIdentityContext: async () => ({ id: owner, aliases: owner === OPPONENT ? [OPPONENT, alias] : [owner] }) }) });
  await Wallet.create({ idGrupo: f.groupId, idWhatsApp: OPPONENT, gold: 50 });
  await assert.rejects(service.settle(f.buyer, f.offer.code), { code: 'AMBIGUOUS_WALLET' });
  assert.equal(await Wallet.countDocuments({ idGrupo: f.groupId }), 4);
  await Wallet.deleteOne({ idGrupo: f.groupId, idWhatsApp: OPPONENT });
  await service.settle(f.buyer, f.offer.code);
  assert.equal((await Wallet.findOne({ idGrupo: f.groupId, idWhatsApp: alias })).gold, 800);
  assert.equal((await Models.Creature.findOne({ creatureId: f.creature.creatureId })).ownerKey, OPPONENT);
});

test('comercio: limites, filtros, grupo, replay e recusa persistente', async () => {
  const f = await marketFixture();
  for (let i = 0; i < 4; i++) {
    const c = await Models.Creature.create(criaturaDados({ ...f.ctx }));
    await f.service.announce(f.ctx, { ...f.args, creatureId: c.creatureId, requestId: 'offer-' + i });
  }
  const extra = await Models.Creature.create(criaturaDados({ ...f.ctx }));
  await assert.rejects(f.service.announce(f.ctx, { ...f.args, creatureId: extra.creatureId, requestId: 'excess' }), { code: 'OFFER_LIMIT' });
  assert.equal((await f.service.list(f.buyer, { query: 'faisca', min: 200, max: 200 })).total, 1);
  assert.equal((await f.service.list(f.buyer, { page: 2 })).rows.length, 0);
  assert.equal((await f.service.list({ ...f.buyer, groupId: 'other-market@g.us' })).total, 0);
  await assert.rejects(f.service.settle({ ...f.buyer, groupId: 'other-market@g.us' }, f.offer.code), { code: 'OFFER_NOT_FOUND' });
  await assert.rejects(f.service.announce(f.ctx, { ...f.args, price: 201 }), { code: 'REQUEST_CONFLICT' });
  await f.service.cancel(f.ctx, f.offer.code);
  const gift = await f.service.announce(f.ctx, { creatureId: f.creature.creatureId, kind: 'GIFT', recipientKey: OPPONENT, requestId: 'gift' });
  assert.equal((await f.service.cancel(f.buyer, gift.code, true)).state, 'DECLINED');
  await assert.rejects(f.service.settle(f.buyer, gift.code), { code: 'OFFER_UNAVAILABLE' });
});

for (const activity of ['training', 'battle', 'expedition', 'reward']) {
  test('comercio: reserva concorrente com ' + activity + ' tem apenas um vencedor', async () => {
    const f = await marketFixture(); await f.service.cancel(f.ctx, f.offer.code);
    const target = { ...f.ctx, creatureId: f.creature.creatureId };
    const start = () => {
      if (activity === 'training') return require('../../../src/utils/games/tico-creatures/progressao-service').criarServicoProgressao().iniciarTreino(target);
      if (activity === 'expedition') return require('../../../src/utils/games/tico-creatures/expedicoes').criarServicoExpedicoes().iniciar(f.ctx, { routeId: 'bosque', creatureId: target.creatureId, requestId: 'exp' });
      if (activity === 'reward') return criarMotorRecompensas({ CreatureModel: Models.Creature, RewardModel: Models.CreatureRewardLedger }).reservarSlotTreino({ ...target, sourceId: 'reward', periodKey: '2026-12-29' });
      return criarServicoBatalha({ snapshots: { prepararEquipe: async () => ({ status: 'OK', team: [combatant(target.creatureId)] }) } }).criarDesafio({ groupId: f.groupId, challengerKey: OWNER, opponentKey: OPPONENT, requestId: 'battle' });
    };
    const results = await Promise.allSettled([f.service.announce(f.ctx, { ...f.args, requestId: 'race' }), start()]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const row = await Models.Creature.findOne({ creatureId: target.creatureId });
    if (results[0].status === 'fulfilled') {
      assert.equal(row.commerceReservation, results[0].value.code);
      await assert.rejects(start(), { code: 'CREATURE_RESERVED' });
    } else {
      assert.equal(row.commerceReservation, null);
      assert.ok(['STARTED', 'CREATED', 'RESERVED'].includes(results[1].value.status));
      await assert.rejects(f.service.announce(f.ctx, { ...f.args, requestId: 'after' }), { code: 'CREATURE_BUSY' });
    }
  });
}

test('comercio: tutores revogados, atributos preservados e dupla oferta bloqueada', async () => {
  const f = await marketFixture();
  await Models.Creature.updateOne({ creatureId: f.creature.creatureId }, { $set: {
    careTutors: [{ actorKey: THIRD, code: 'tutor', grantedAt: new Date() }],
    careInvites: [{ actorKey: THIRD, code: 'invite', expiresAt: new Date(Date.now() + 60000) }],
  } });
  const before = await Models.Creature.findOne({ creatureId: f.creature.creatureId }).lean();
  await assert.rejects(f.service.announce(f.ctx, { ...f.args, requestId: 'duplicate' }), { code: 'CREATURE_RESERVED' });
  await f.service.settle(f.buyer, f.offer.code);
  const after = await Models.Creature.findOne({ creatureId: f.creature.creatureId }).lean();
  for (const key of ['creatureId', 'speciesId', 'xp', 'level', 'currentFormId', 'allocatedStats', 'equippedMoveIds', 'evolutionHistory', 'capturedAt']) assert.deepEqual(after[key], before[key]);
  assert.deepEqual(after.careTutors, []); assert.deepEqual(after.careInvites, []);
  const buyerCollection = await Models.CreatureCollection.findOne(f.buyer).lean();
  assert.deepEqual(buyerCollection.teamCreatureIds, []); assert.equal(buyerCollection.companionCreatureId, null);
});

test('comercio: XP pendente de batalha impede oferta ate liquidacao da recompensa', async () => {
  const f = await marketFixture(); await f.service.cancel(f.ctx, f.offer.code);
  const battle = await Models.CreatureBattle.create({
    battleId: id('pending'), groupId: f.groupId, challengerKey: OWNER, participantKeys: [OWNER],
    mode: 'PVE', bossId: 'eco', opponentKey: 'npc:pending', randomSeed: 'seed', invitationExpiresAt: new Date(), endReason: 'TEAM_DEFEATED', challengerTeam: [combatant(f.creature.creatureId)], opponentTeam: [combatant('npc')],
    status: 'FINISHED', outcome: 'CHALLENGER_WIN', activeSlot: false, contributedKeys: [OWNER], finishedAt: new Date(),
  });
  await assert.rejects(f.service.announce(f.ctx, { ...f.args, requestId: 'pending' }), { code: 'REWARD_PENDING' });
  const service = criarServicoBatalha({ rewards: criarMotorRecompensas({ CreatureModel: Models.Creature, RewardModel: Models.CreatureRewardLedger }) });
  await service.consultarBatalha({ ...f.ctx, battleId: battle.battleId });
  assert.ok((await Models.CreatureBattle.findOne({ battleId: battle.battleId })).rewardSettledKeys.includes(OWNER));
  assert.equal((await f.service.announce(f.ctx, { ...f.args, requestId: 'paid' })).state, 'OPEN');
  const offer = await Models.CreatureTrade.findOne({ ...f.ctx, state: 'OPEN' });
  await f.service.settle(f.buyer, offer.code);
  const history = await service.consultarBatalha({ ...f.ctx, battleId: battle.battleId });
  assert.equal(history.battle.rewardStatus, 'APPLIED');
});

test('comercio: troca reverte ambos os individuos quando a segunda transferencia falha', async () => {
  const f = await marketFixture(); await f.service.cancel(f.ctx, f.offer.code);
  const other = await Models.Creature.create(criaturaDados(f.buyer));
  const offer = await f.service.announce(f.ctx, { kind: 'SWAP', creatureId: f.creature.creatureId, recipientKey: OPPONENT, requestedCreatureId: other.creatureId, requestId: 'swap-failure' });
  const brokenCreature = new Proxy(Models.Creature, { get(target, key) {
    if (key === 'updateOne') return (filter, update, options) => {
      if (filter.creatureId === other.creatureId && update.$set?.ownerKey === OWNER) throw Error('second-transfer');
      return target.updateOne(filter, update, options);
    };
    return Reflect.get(target, key);
  } });
  const broken = criarComercio({ ...f.options, models: { ...Models, Creature: brokenCreature } });
  await assert.rejects(broken.settle(f.buyer, offer.code), /second-transfer/);
  assert.equal((await Models.Creature.findOne({ creatureId: f.creature.creatureId })).ownerKey, OWNER);
  assert.equal((await Models.Creature.findOne({ creatureId: other.creatureId })).ownerKey, OPPONENT);
  assert.equal((await Models.CreatureTrade.findOne({ code: offer.code })).state, 'OPEN');
  assert.equal((await Models.CreatureCollection.findOne(f.ctx)).companionCreatureId, f.creature.creatureId);
});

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
    (parsed.port === '27018' || parsed.port === '27181') &&
    /^tico_creatures_it_[a-z0-9_]+$/u.test(database) &&
    !parsed.username &&
    !parsed.password &&
    (parsed.port === '27018' ? !parsed.search : parsed.search === '?replicaSet=tico_creatures_it_rs') &&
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
let destinoConfirmado = false;
mongoose.set('bufferCommands', false);

test.before(async () => {
  await mongoose.connect(testUri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
    maxPoolSize: 8,
  });
  assert.equal(mongoose.connection.name, databaseName);
  if (new URL(testUri).port === '27181') {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.equal(hello.setName, 'tico_creatures_it_rs');
    assert.equal(hello.isWritablePrimary, true);
  }
  destinoConfirmado = true;
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(Models).map(model => model.init()));
});

test.after(async () => {
  if (destinoConfirmado && mongoose.connection.readyState === 1 &&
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
    'tico_creature_trades',
    'tico_legacy_pet_archives',
    'tico_legacy_pet_archive_runs',
    'tico_creature_training_sessions',
    'tico_creature_reward_ledger',
    'tico_creature_battles',
    'tico_creature_eggs',
    'tico_creature_economy_receipts',
    'tico_creature_expeditions',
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

  const conflict = await sistema.sintonizar({ encounterId: criado.encounter.encounterId, groupId, ownerKey: OPPONENT, requestId });
  assert.equal(conflict.status, 'REQUEST_CONFLICT');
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
  await Models.Creature.create([criaturaDados({groupId, creatureId:'battle-creature-owner'}), criaturaDados({groupId, ownerKey:OPPONENT, creatureId:'battle-creature-opponent'})]);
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

test('ledger usa o valor salvo e recupera crédito interrompido sem duplicar', async () => {
  const creature = await Models.Creature.create(criaturaDados());
  const reward = await Models.CreatureRewardLedger.create({
    rewardId: id('reward'), sourceType: 'TRAINING', sourceId: id('source'),
    rewardType: 'CREATURE_XP', ownerKey: OWNER, groupId: creature.groupId,
    creatureId: creature.creatureId, amount: 35, periodKey: '2026-12-16', periodSlot: 1,
  });
  const Real = Models.CreatureRewardLedger;
  const broken = { findOne: (...args) => Real.findOne(...args), findOneAndUpdate: (filter, update, opts) => {
    if (update.$set?.status === 'APPLIED') throw Error('interrupção simulada depois de gravar XP');
    return Real.findOneAndUpdate(filter, update, opts);
  } };
  const before = criarMotorRecompensas({ CreatureModel: Models.Creature, RewardModel: broken });
  const row = reward.toObject();
  assert.equal((await before.aplicarRecompensaXp({ ...row, rewardId: 'nonexistent' })).status, 'REWARD_NOT_FOUND');
  assert.equal((await before.aplicarRecompensaXp({ ...row, ownerKey: OPPONENT })).status, 'REWARD_INVALID');
  assert.equal((await before.aplicarRecompensaXp({ ...row, amount: 99999 })).status, 'RECOVERY_PENDING');
  assert.equal((await Models.Creature.findOne({ creatureId: creature.creatureId })).xp, 35);
  const after = criarMotorRecompensas({ CreatureModel: Models.Creature, RewardModel: Real });
  assert.equal((await after.aplicarRecompensaXp(row)).status, 'APPLIED');
  const item = await Models.Creature.findOne({ creatureId: creature.creatureId }).lean();
  assert.equal(item.xp, 35);
  assert.deepEqual(item.xpRewardReceipts, [reward.rewardId]);
});
test('captura persistida recupera após falha na materialização', async () => {
  const groupId = '120363000002@g.us';
  const Real = Models.Creature;
  const interrupted = { findOne: (...args) => Real.findOne(...args), create: async () => { throw Error('interrupção simulada'); } };
  const opts = { EncounterModel: Models.CreatureEncounter, random: () => 0, agora: () => new Date('2026-12-16T22:00:00Z') };
  const before = criarSistemaEncontros({ ...opts, CreatureModel: interrupted });
  const created = await before.criarEncontro(groupId);
  const args = { encounterId: created.encounter.encounterId, groupId, ownerKey: OWNER, requestId: 'resume-after-loss' };
  assert.equal((await before.sintonizar(args)).status, 'CAPTURED_PENDING');
  assert.equal(await Real.countDocuments({ encounterId: args.encounterId }), 0);
  const after = criarSistemaEncontros({ ...opts, CreatureModel: Real });
  assert.equal((await after.sintonizar(args)).status, 'REPLAYED');
  assert.equal(await Real.countDocuments({ encounterId: args.encounterId }), 1);
});
test('transação replica set aborta alteração de criatura e coleção juntas', { skip: new URL(testUri).port !== '27181' }, async () => {
  const groupId = '120363000003@g.us';
  const creatureId = id('rollback');
  const session = await mongoose.startSession();
  try {
    await assert.rejects(session.withTransaction(async () => {
      await Models.Creature.create([criaturaDados({ creatureId, groupId })], { session });
      await Models.CreatureCollection.create([{ ownerKey: OWNER, groupId, teamCreatureIds: [creatureId] }], { session });
      throw Error('rollback intencional');
    }), /rollback intencional/u);
  } finally { await session.endSession(); }
  assert.equal(await Models.Creature.countDocuments({ creatureId }), 0);
  assert.equal(await Models.CreatureCollection.countDocuments({ ownerKey: OWNER, groupId }), 0);
});

test('busca MongoDB mantém posições reais e isola dono e grupo', async () => {
 const { criarConsultas }=require('../../../src/handlers/diversao/tico-creatures/consultas');
 const groupId='120363000020@g.us';
 const data=(overrides)=>criaturaDados({groupId,...overrides});
 const first=await Models.Creature.create(data({speciesId:'tc_mare_lutrim',nickname:'Rio',createdAt:new Date('2026-12-01')}));
 const second=await Models.Creature.create(data({speciesId:'tc_chama_cendril',nickname:'Faísca',createdAt:new Date('2026-12-02')}));
 const third=await Models.Creature.create(data({speciesId:'tc_chama_fulgorim',nickname:'Brisa',createdAt:new Date('2026-12-03')}));
 await Models.Creature.create(data({speciesId:'tc_chama_cendril',nickname:'Faísca',ownerKey:OPPONENT}));
 await Models.Creature.create(data({speciesId:'tc_chama_cendril',nickname:'Faísca',groupId:'120363000021@g.us'}));
 const consulta=criarConsultas({CreatureModel:Models.Creature,CreatureCollectionModel:Models.CreatureCollection});
 const r=await consulta.consultarColecao(OWNER,groupId,1,{busca:'chama'});
 assert.deepEqual(r.criaturas.map(c=>c.creatureId),[second.creatureId,third.creatureId]);
 assert.deepEqual(r.posicoes,[2,3]);
 assert.equal(r.total,2);assert.equal(r.totalColecao,3);assert.equal(r.speciesIds.length,3);
 assert.equal((await consulta.consultarCriaturaPorIndice(OWNER,groupId,2)).criatura.creatureId,second.creatureId);
 const accent=await consulta.consultarColecao(OWNER,groupId,1,{busca:'faisca'});
 assert.equal(accent.total,1);assert.deepEqual(accent.posicoes,[2]);
 assert.equal((await consulta.consultarColecao(OWNER,groupId,1,{busca:'.*'})).total,0);
 assert.equal((await consulta.consultarCriaturaPorIndice(OWNER,groupId,1)).criatura.creatureId,first.creatureId);
});

test('kit diário concorrente, consumo transacional e replay em outro encontro', {skip:new URL(testUri).port!=='27181'}, async()=>{
 const {criarServicoKit}=require('../../../src/utils/games/tico-creatures/kit-captura');
 const groupId='120363000030@g.us',ctx={groupId,ownerKey:OWNER};
 let now=new Date('2026-12-16T15:00:00Z');
 const kit=criarServicoKit({CollectionModel:Models.CreatureCollection,agora:()=>now});
 const claims=await Promise.all([kit.resgatar(ctx),kit.resgatar(ctx)]);
 assert.deepEqual(claims.map(r=>r.status).sort(),['ALREADY_CLAIMED','CLAIMED']);
 assert.equal((await kit.consultar(ctx)).kit.iris,2);
 const service=criarSistemaEncontros({EncounterModel:Models.CreatureEncounter,CreatureModel:Models.Creature,agora:()=>now,random:()=>0,kit});
 const created=await service.criarEncontro(groupId);
 const first={encounterId:created.encounter.encounterId,...ctx,requestId:'kit-capture',instrument:'IRIS'};
 const replies=await Promise.all([service.sintonizar(first),service.sintonizar(first)]);
 assert.ok(replies.every(r=>['CAPTURED','REPLAYED'].includes(r.status)));
 assert.equal((await kit.consultar(ctx)).kit.iris,1);
 assert.equal(await Models.Creature.countDocuments({encounterId:first.encounterId}),1);
 now=new Date(now.getTime()+31*60*1000);
 const next=await service.criarEncontro(groupId);
 assert.equal(next.status,'CREATED');
 assert.equal((await service.sintonizar({...first,encounterId:next.encounter.encounterId})).status,'REPLAYED');
 assert.equal((await kit.consultar(ctx)).kit.iris,1);
 const denied=await service.sintonizar({encounterId:next.encounter.encounterId,groupId,ownerKey:OPPONENT,requestId:'no-kit',instrument:'IRIS'});
 assert.equal(denied.status,'INSUFFICIENT_ITEM');
 const row=await Models.CreatureEncounter.findOne({encounterId:next.encounter.encounterId}).lean();
 assert.equal(row.status,'ACTIVE');assert.equal(row.attemptCount,0);
});
test('interrupção de materialização com esfera aborta tudo no replica set', {skip:new URL(testUri).port!=='27181'}, async()=>{
 const {criarServicoKit}=require('../../../src/utils/games/tico-creatures/kit-captura');
 const groupId='120363000031@g.us',ctx={groupId,ownerKey:OWNER},agora=()=>new Date('2026-12-16T16:00:00Z');
 const kit=criarServicoKit({CollectionModel:Models.CreatureCollection,agora});await kit.resgatar(ctx);
 const broken={findOne:(...args)=>Models.Creature.findOne(...args),create:async()=>{throw Error('falha de persistência simulada');}};
 const service=criarSistemaEncontros({EncounterModel:Models.CreatureEncounter,CreatureModel:broken,agora,kit,random:()=>0});
 const created=await service.criarEncontro(groupId);
 await assert.rejects(service.sintonizar({...ctx,encounterId:created.encounter.encounterId,requestId:'abort-item',instrument:'ECLIPSE'}),/falha de persistência/u);
 assert.equal((await kit.consultar(ctx)).kit.eclipse,1);
 const row=await Models.CreatureEncounter.findOne({encounterId:created.encounter.encounterId}).lean();
 assert.equal(row.status,'ACTIVE');assert.equal(row.attemptCount,0);
});
test('região especial só em evento e respeita intervalo de sete dias',async()=>{
 const groupId='120363000032@g.us';let now=new Date('2026-12-16T15:00:00Z');
 const service=criarSistemaEncontros({EncounterModel:Models.CreatureEncounter,CreatureModel:Models.Creature,agora:()=>now,random:()=>0});
 assert.equal((await service.criarEncontro(groupId,{habitatId:'ruinas-do-eco'})).status,'INVALID_HABITAT');
 const event=await service.criarEncontro(groupId,{habitatId:'ruinas-do-eco',source:'EVENT'});
 assert.equal(event.encounter.speciesId,'tc_sombra_umbravox');
 assert.equal((await service.sintonizar({encounterId:event.encounter.encounterId,groupId,ownerKey:OWNER,requestId:'special-capture'})).status,'CAPTURED');
 now=new Date(now.getTime()+31*60*1000);
 assert.equal((await service.criarEncontro(groupId,{habitatId:'ruinas-do-eco',source:'EVENT'})).status,'EVENT_COOLDOWN');
 assert.equal((await service.criarEncontro(groupId,{habitatId:'delta-das-conchas'})).status,'CREATED');
});
test('incubação real não depende de mensagens e choca apenas uma criatura',async()=>{
 const {criarServicoIncubacao,INCUBACAO_MS}=require('../../../src/utils/games/tico-creatures/incubacao');
 const ctx={groupId:'120363000033@g.us',ownerKey:OWNER};let now=new Date('2026-12-16T12:00:00Z');
 const service=criarServicoIncubacao({EggModel:Models.CreatureEgg,CreatureModel:Models.Creature,agora:()=>now,random:()=>0});
 const starts=await Promise.all([service.iniciar(ctx),service.iniciar(ctx)]);
 assert.deepEqual(starts.map(r=>r.status).sort(),['ACTIVE_EXISTS','STARTED']);
 const egg=starts.find(r=>r.status==='STARTED').egg;
 assert.equal((await service.chocar(ctx)).status,'NOT_READY');
 now=new Date(now.getTime()+INCUBACAO_MS);
 const results=await Promise.all([service.chocar(ctx),service.chocar(ctx)]);
 assert.equal(results.filter(r=>r.status==='HATCHED').length,1);
 assert.equal(await Models.Creature.countDocuments({creatureId:egg.creatureId,acquisitionMethod:'INCUBATION'}),1);
 assert.equal((await service.iniciar(ctx)).status,'DAILY_LIMIT');
 assert.equal((await service.chocar({...ctx,ownerKey:OPPONENT})).status,'EMPTY');
});
test('ovo confirmado recupera materialização após falha sem duplicar criatura',async()=>{
 const {criarServicoIncubacao,INCUBACAO_MS}=require('../../../src/utils/games/tico-creatures/incubacao');
 const ctx={groupId:'120363000034@g.us',ownerKey:OWNER};let now=new Date('2026-12-16T12:00:00Z');
 const broken={findOne:(...args)=>Models.Creature.findOne(...args),create:async()=>{throw Error('simulated');}};
 const before=criarServicoIncubacao({EggModel:Models.CreatureEgg,CreatureModel:broken,agora:()=>now,random:()=>0});
 const created=await before.iniciar(ctx);
 now=new Date(now.getTime()+INCUBACAO_MS);
 assert.equal((await before.chocar(ctx)).status,'RECOVERY_PENDING');
 assert.equal((await Models.CreatureEgg.findOne({eggId:created.egg.eggId})).status,'HATCHING');
 const after=criarServicoIncubacao({EggModel:Models.CreatureEgg,CreatureModel:Models.Creature,agora:()=>now});
 assert.equal((await after.chocar(ctx)).status,'HATCHED');
 assert.equal((await after.chocar(ctx)).status,'EMPTY');
 assert.equal(await Models.Creature.countDocuments({creatureId:created.egg.creatureId}),1);
});

test('cuidados concorrentes não duplicam vínculo; ausência não apaga progresso',async()=>{
 const {criarServicoCuidados}=require('../../../src/utils/games/tico-creatures/cuidados');
 const ctx={groupId:'120363000040@g.us',ownerKey:OWNER};let now=new Date('2026-12-16T12:00:00Z');
 const creature=await Models.Creature.create(criaturaDados({...ctx,xp:558,bond:12,capturedAt:now,careState:{fullness:50,hygiene:50,health:80,energy:70,happiness:30,lastNeedsUpdate:now}}));
 const service=criarServicoCuidados({CreatureModel:Models.Creature,now:()=>now});
 const results=await Promise.all([service.cuidar(ctx,{creatureId:creature.creatureId,action:'alimentar',requestId:'care-same'}),service.cuidar(ctx,{creatureId:creature.creatureId,action:'alimentar',requestId:'care-same'})]);
 assert.deepEqual(results.map(r=>r.status).sort(),['CARED','REPLAYED']);
 const row=await Models.Creature.findOne({creatureId:creature.creatureId}).lean();
 assert.equal(row.bond,16);assert.equal(row.careState.fullness,80);assert.equal(row.careCount,1);
 assert.equal((await service.cuidar(ctx,{creatureId:creature.creatureId,action:'alimentar',requestId:'care-second'})).status,'COOLDOWN');
 now=new Date(now.getTime()+100*86400000);
 const later=await service.consultar(ctx,creature.creatureId);
 assert.equal(later.bond,16);assert.equal(later.creature.xp,558);assert.ok(later.care.fullness>=35);assert.ok(later.care.health>0);
 assert.equal((await service.consultar({...ctx,ownerKey:OPPONENT},creature.creatureId)).status,'CREATURE_NOT_FOUND');
});
test('convite de tutor requer consentimento, limita escopo e permite revogação',async()=>{
 const {criarServicoCuidados}=require('../../../src/utils/games/tico-creatures/cuidados');
 const ctx={groupId:'120363000041@g.us',ownerKey:OWNER};
 const now=new Date('2026-12-16T12:00:00Z');
 const c=await Models.Creature.create(criaturaDados({...ctx,bond:20,capturedAt:now,careState:{hygiene:50,lastNeedsUpdate:now}}));
 const service=criarServicoCuidados({CreatureModel:Models.Creature,now:()=>now,token:()=> 'aabbccddeeff'});
 const invite=await service.convidarTutor(ctx,c.creatureId,OPPONENT);assert.equal(invite.status,'INVITED');
 assert.equal((await service.aceitarTutor({...ctx,ownerKey:'5511777777777@s.whatsapp.net'},invite.code)).status,'CREATURE_NOT_FOUND');
 const target={...ctx,ownerKey:OPPONENT};
 assert.equal((await service.cuidar(target,{tutorCode:invite.code,action:'banhar',requestId:'before-accept'})).status,'CREATURE_NOT_FOUND');
 assert.equal((await service.aceitarTutor(target,invite.code)).status,'TUTOR_ACCEPTED');
 const cared=await service.cuidar(target,{tutorCode:invite.code,action:'banhar',requestId:'tutor-care'});
 assert.equal(cared.status,'CARED');assert.equal(cared.creature.bond,20);
 assert.equal((await service.apelidar(target,c.creatureId,'Roubo')).status,'CREATURE_NOT_FOUND');
 assert.equal((await service.apelidar(ctx,c.creatureId,'Faísca')).status,'RENAMED');
 assert.equal((await service.removerTutor(ctx,c.creatureId,invite.code)).status,'TUTOR_REMOVED');
 assert.equal((await service.cuidar(target,{tutorCode:invite.code,action:'brincar',requestId:'after-removal'})).status,'CREATURE_NOT_FOUND');
});
test('transformação exige prévia válida e preserva identidade e orçamento',async()=>{
 const {criarServicoCuidados}=require('../../../src/utils/games/tico-creatures/cuidados');
 const {xpTotalParaNivel}=require('../../../src/utils/games/tico-creatures/progressao');
 const {atributosBaseCriatura}=require('../../../src/config/tico-creatures/desenvolvimento');
 const ctx={groupId:'120363000042@g.us',ownerKey:OWNER};const xp=xpTotalParaNivel(20);
 const c=await Models.Creature.create(criaturaDados({...ctx,xp,bond:40}));
 const service=criarServicoCuidados({CreatureModel:Models.Creature,token:()=> '112233445566'});
 assert.equal((await service.confirmarEvolucao(ctx,c.creatureId,'112233445566')).status,'INVALID_CONFIRMATION');
 const preview=await service.prepararEvolucao(ctx,c.creatureId,'cendril-brasalto');assert.equal(preview.status,'EVOLUTION_PREVIEW');
 assert.equal((await service.confirmarEvolucao(ctx,c.creatureId,'000000000000')).status,'INVALID_CONFIRMATION');
 const results=await Promise.all([service.confirmarEvolucao(ctx,c.creatureId,preview.offer.token),service.confirmarEvolucao(ctx,c.creatureId,preview.offer.token)]);
 assert.equal(results.filter(r=>r.status==='EVOLVED').length,1);
 const row=await Models.Creature.findOne({creatureId:c.creatureId}).lean();
 assert.equal(row.xp,xp);assert.equal(row.bond,40);assert.equal(row.speciesId,c.speciesId);assert.equal(row.evolutionHistory.length,1);
 assert.equal(Object.values(atributosBaseCriatura(row)).reduce((a,b)=>a+b,0),200);
 assert.equal(atributosBaseCriatura(row).attack,70);
 assert.equal((await service.prepararEvolucao(ctx,c.creatureId,'cendril-carvaguarda')).status,'FORM_LOCKED');
});
test('treino concede técnica desbloqueada, foco e vínculo uma única vez',async()=>{
 const {criarServicoProgressao,DURACAO_TREINO_MS}=require('../../../src/utils/games/tico-creatures/progressao-service');
 const {xpTotalParaNivel}=require('../../../src/utils/games/tico-creatures/progressao');
 const ctx={groupId:'120363000043@g.us',ownerKey:OWNER};let now=new Date('2026-12-16T12:00:00Z');
 const xp=xpTotalParaNivel(10)-35;
 const c=await Models.Creature.create(criaturaDados({...ctx,xp,bond:1,learnedTechniqueIds:['tc_impacto_basico'],equippedTechniqueIds:['tc_impacto_basico']}));
 const service=criarServicoProgressao({CreatureModel:Models.Creature,TrainingModel:Models.CreatureTrainingSession,RewardModel:Models.CreatureRewardLedger,agora:()=>now});
 const args={...ctx,creatureId:c.creatureId};
 assert.equal((await service.iniciarTreino({...args,focus:'guarda'})).status,'STARTED');
 now=new Date(now.getTime()+30*60000+1);
 assert.equal((await service.resgatarTreino(args)).status,'CLAIMED');
 assert.equal((await service.resgatarTreino(args)).status,'ALREADY_CLAIMED');
 const row=await Models.Creature.findOne({creatureId:c.creatureId}).lean();
 assert.equal(row.level,10);assert.equal(row.bond,3);assert.equal(row.trainingFocus,'guarda');assert.ok(row.learnedTechniqueIds.includes('tc_escudo_sereno'));
});

test('chefões reais: CAS, recibo persistente, reinício lógico e XP diário idempotente por jogador',async()=>{
 const groupId='integration-boss@g.us';const c1=await Models.Creature.create(criaturaDados({groupId,ownerKey:OWNER}));const c2=await Models.Creature.create(criaturaDados({groupId,ownerKey:OPPONENT}));
 const snapshots={prepararEquipe:async({ownerKey})=>({status:'OK',team:[{...combatant(ownerKey===OWNER?c1.creatureId:c2.creatureId),stats:{vigor:150,attack:180,defense:140,agility:150},vigor:150,maxVigor:150,techniques:[{moveId:'tc_impacto_basico',name:'Impacto',affinity:'Neutra',category:'OFFENSIVE',power:40,priority:0,cooldownTurns:0,cooldownRemaining:0}]}]})};
 const rewards=criarMotorRecompensas({CreatureModel:Models.Creature,RewardModel:Models.CreatureRewardLedger});const opts={BattleModel:Models.CreatureBattle,snapshots,rewards};
 let svc=criarServicoBatalha(opts);let c=await svc.criarDesafio({groupId,challengerKey:OWNER,opponentKey:OPPONENT,mode:'COOP',bossId:'eco',requestId:'raid'});assert.equal(c.status,'CREATED');
 assert.equal((await svc.aceitarDesafio({groupId,ownerKey:OPPONENT,battleId:c.battle.battleId})).status,'ACCEPTED');
 const first={groupId,ownerKey:OWNER,type:'MOVE',value:1,requestId:'raid-1'};const rr=await Promise.all([svc.submeterAcao(first),svc.submeterAcao(first)]);assert.ok(rr.some(r=>r.status==='TURN_RESOLVED'));
 svc=criarServicoBatalha(opts);assert.equal((await svc.submeterAcao(first)).status,'ACTION_REPLAY');
 const swap=await svc.submeterAcao({groupId,ownerKey:OWNER,type:'SWITCH',value:2,requestId:'raid-swap'});assert.equal(swap.status,'TURN_RESOLVED');
 let end=await svc.submeterAcao({groupId,ownerKey:OPPONENT,type:'MOVE',value:1,requestId:'raid-2'});for(let k=3;k<12&&end.battle.status!=='FINISHED';k++)end=await svc.submeterAcao({groupId,ownerKey:OPPONENT,type:'MOVE',value:1,requestId:'raid-'+k});
 assert.equal(end.battle.outcome,'CHALLENGER_WIN');
 for(const ownerKey of [OWNER,OPPONENT]){const p=await svc.consultarBatalha({groupId,ownerKey,battleId:c.battle.battleId});assert.equal(p.battle.rewardStatus,'APPLIED');}
 assert.equal((await Models.Creature.findOne({creatureId:c1.creatureId})).xp,15);assert.equal((await Models.Creature.findOne({creatureId:c2.creatureId})).xp,15);
 assert.equal(await Models.CreatureRewardLedger.countDocuments({groupId,sourceType:'BATTLE',status:'APPLIED'}),2);
 const next=await svc.criarDesafio({groupId,challengerKey:OWNER,mode:'PVE',bossId:'eco',requestId:'next'});assert.equal(next.status,'CREATED');assert.equal((await svc.submeterAcao(first)).status,'ACTION_REPLAY');
 let win=await svc.submeterAcao({groupId,ownerKey:OWNER,type:'MOVE',value:1,requestId:'solo-victory'});if(win.battle.status!=='FINISHED')win=await svc.submeterAcao({groupId,ownerKey:OWNER,type:'MOVE',value:1,requestId:'solo-victory2'});assert.equal(win.battle.outcome,'CHALLENGER_WIN');assert.equal(win.battle.rewardStatus,'DAILY_LIMIT');assert.equal((await Models.Creature.findOne({creatureId:c1.creatureId})).xp,15);
});

test('loja real: carteira central exata, concorrência e comprovante único sem apagar aliases',{skip:new URL(testUri).port!=='27181'},async()=>{
 const {criarServicoEconomia}=require('../../../src/utils/games/tico-creatures/economia');const {resolverCarteiraCompra}=require('../../../src/utils/carteira');const Wallet=require('../../../src/models/CarteiraGrupo');await Wallet.init();
 const groupId='integration-store@g.us',ctx={ownerKey:OWNER,groupId},alias='12345678901@lid';
 const resolveWallet=(owner,group,options)=>resolverCarteiraCompra(owner,group,{...options,resolveIdentityContext:async()=>({id:OWNER,aliases:[OWNER,alias]})});
 await Wallet.create({idWhatsApp:alias,idGrupo:groupId,gold:1000});
 const svc=criarServicoEconomia({resolveWallet});const order={itemId:'iris',quantity:2,requestId:'buy-once'};
 const result=await Promise.all([svc.comprarItem(ctx,order),svc.comprarItem(ctx,order)]);assert.deepEqual(result.map(r=>r.status).sort(),['PURCHASED','REPLAYED']);
 const wallet=()=>Wallet.findOne({idWhatsApp:alias,idGrupo:groupId}).lean();assert.equal((await wallet()).gold,840);assert.equal((await wallet()).goldHistory.length,1);assert.equal((await svc.consultar(ctx)).inventory.iris,2);
 assert.equal((await svc.comprarItem(ctx,{...order,quantity:3})).status,'REQUEST_CONFLICT');
 assert.equal((await svc.comprarItem(ctx,{itemId:'eclipse',quantity:10,requestId:'too-expensive'})).status,'GOLD_INSUFICIENTE');assert.equal((await wallet()).gold,840);
 await Models.CreatureCollection.updateOne(ctx,{$set:{'inventory.iris':99}});assert.equal((await svc.comprarItem(ctx,{itemId:'iris',quantity:1,requestId:'cap'})).status,'INVENTORY_FULL');assert.equal((await wallet()).gold,840);
 await Wallet.create({idWhatsApp:OWNER,idGrupo:groupId,gold:500});assert.equal((await svc.comprarItem(ctx,{itemId:'racao',quantity:1,requestId:'ambiguous'})).status,'AMBIGUOUS_WALLET');assert.equal(await Wallet.countDocuments({idGrupo:groupId}),2);
 assert.equal(await Models.CreatureEconomyReceipt.countDocuments(ctx),1);assert.equal((await wallet()).gold,840);
 assert.equal((await svc.consultar({ownerKey:OWNER,groupId:'other-store@g.us'})).inventory.iris,0);
});
test('consumo de item de cuidado preserva limites e reverte a ação se não houver estoque',{skip:new URL(testUri).port!=='27181'},async()=>{
 const {criarServicoEconomia}=require('../../../src/utils/games/tico-creatures/economia');
 const groupId='integration-care-item@g.us',ctx={ownerKey:OWNER,groupId};const date=new Date();
 const creature=await Models.Creature.create(criaturaDados({...ctx,capturedAt:date,careState:{fullness:40,lastNeedsUpdate:date}}));
 const svc=criarServicoEconomia();const request={itemId:'racao',creatureId:creature.creatureId,requestId:'care-item'};
 assert.equal((await svc.usarItem(ctx,request)).status,'ITEM_INSUFFICIENT');let row=await Models.Creature.findOne({creatureId:creature.creatureId});assert.equal(row.careState.fullness,40);assert.equal(row.bond,0);
 await Models.CreatureCollection.updateOne(ctx,{$set:{'inventory.racao':2}});
 const result=await Promise.all([svc.usarItem(ctx,request),svc.usarItem(ctx,request)]);assert.deepEqual(result.map(r=>r.status).sort(),['REPLAYED','USED']);
 row=await Models.Creature.findOne({creatureId:creature.creatureId});assert.equal(row.careState.fullness,90);assert.equal(row.bond,4);assert.equal((await svc.consultar(ctx)).inventory.racao,1);
 assert.equal((await svc.usarItem(ctx,{...request,requestId:'care-repeat'})).status,'COOLDOWN');assert.equal((await svc.consultar(ctx)).inventory.racao,1);
 assert.equal((await svc.usarItem({ownerKey:OPPONENT,groupId},{...request,requestId:'foreign'})).status,'CREATURE_NOT_FOUND');
});
test('captura consome o kit primeiro e depois o estoque persistente, em transação',{skip:new URL(testUri).port!=='27181'},async()=>{
 const {criarServicoKit}=require('../../../src/utils/games/tico-creatures/kit-captura');
 const groupId='integration-stock-capture@g.us',ctx={ownerKey:OWNER,groupId};let now=new Date('2026-12-29T10:00:00Z');const kit=criarServicoKit({agora:()=>now});
 await kit.resgatar(ctx);await Models.CreatureCollection.updateOne(ctx,{$set:{'captureKit.iris':1,'inventory.iris':3}});
 const session=await mongoose.startSession();try{await session.withTransaction(async()=>{assert.equal(await kit.consumir(ctx,'IRIS',session),true)});
 let row=await Models.CreatureCollection.findOne(ctx);assert.equal(row.captureKit.iris,0);assert.equal(row.inventory.iris,3);
 await session.withTransaction(async()=>{assert.equal(await kit.consumir(ctx,'IRIS',session),true)});row=await Models.CreatureCollection.findOne(ctx);assert.equal(row.inventory.iris,2);
 now=new Date('2026-12-30T10:00:00Z');await kit.resgatar(ctx);row=await Models.CreatureCollection.findOne(ctx);assert.equal(row.captureKit.iris,2);assert.equal(row.inventory.iris,2);
 }finally{await session.endSession();}
});
test('expedições reais têm prazo, isolamento, resgate concorrente e recuperação do XP sem duplicação',{skip:new URL(testUri).port!=='27181'},async()=>{
 const {criarServicoExpedicoes}=require('../../../src/utils/games/tico-creatures/expedicoes');const {criarInventario}=require('../../../src/utils/games/tico-creatures/inventario');
 const groupId='integration-expedition@g.us',ctx={ownerKey:OWNER,groupId};const creature=await Models.Creature.create(criaturaDados(ctx));let now=new Date('2026-12-29T12:00:00Z');
 const realReward=criarMotorRecompensas({CreatureModel:Models.Creature,RewardModel:Models.CreatureRewardLedger});let failXp=true;
 const rewards={...realReward,aplicarRecompensaXp:async r=>failXp?{status:'RECOVERY_PENDING'}:realReward.aplicarRecompensaXp(r)};
 let svc=criarServicoExpedicoes({now:()=>now,rewards});const args={routeId:'delta',creatureId:creature.creatureId,requestId:'exp-once'};
 const starts=await Promise.all([svc.iniciar(ctx,args),svc.iniciar(ctx,args)]);assert.ok(starts.some(r=>r.status==='STARTED'));const exp=starts.find(r=>r.status==='STARTED').expedition;assert.equal(await Models.CreatureExpedition.countDocuments(ctx),1);
 assert.equal((await svc.resgatar(ctx,exp.expeditionId)).status,'NOT_READY');assert.equal((await svc.resgatar({ownerKey:OPPONENT,groupId},exp.expeditionId)).status,'NOT_FOUND');
 now=new Date(now.getTime()+60*60000);const stock=criarInventario();await stock.preparar(ctx);await Models.CreatureCollection.updateOne(ctx,{$set:{'inventory.iris':99}});
 assert.equal((await svc.resgatar(ctx,exp.expeditionId)).status,'INVENTORY_FULL');assert.equal((await Models.CreatureExpedition.findOne(ctx)).status,'RUNNING');
 await Models.CreatureCollection.updateOne(ctx,{$set:{'inventory.iris':0}});assert.equal((await svc.resgatar(ctx,exp.expeditionId)).status,'RECOVERY_PENDING');assert.equal((await stock.consultar(ctx)).iris,2);
 failXp=false;svc=criarServicoExpedicoes({now:()=>now,rewards});const claims=await Promise.all([svc.resgatar(ctx,exp.expeditionId),svc.resgatar(ctx,exp.expeditionId)]);assert.ok(claims.some(r=>r.status==='CLAIMED'));assert.equal((await stock.consultar(ctx)).iris,2);
 assert.equal((await Models.Creature.findOne({creatureId:creature.creatureId})).xp,15);assert.equal((await svc.resgatar(ctx,exp.expeditionId)).status,'ALREADY_CLAIMED');
 assert.equal((await svc.iniciar(ctx,{...args,requestId:'another'})).status,'DAILY_LIMIT');assert.equal((await svc.iniciar(ctx,args)).status,'REPLAYED');
});

test('esfera comprada participa da mesma transação de captura e não é perdida em falha de materialização',{skip:new URL(testUri).port!=='27181'},async()=>{
 const {criarServicoKit}=require('../../../src/utils/games/tico-creatures/kit-captura');const groupId='integration-purchased-capture@g.us',ctx={groupId,ownerKey:OWNER},agora=()=>new Date('2026-12-29T15:00:00Z');
 await Models.CreatureCollection.create({...ctx,inventory:{eclipse:2}});const kit=criarServicoKit({agora});
 const broken={findOne:(...args)=>Models.Creature.findOne(...args),create:async()=>{throw Error('simulated-write-failure');}};
 const opts={EncounterModel:Models.CreatureEncounter,agora,kit,random:()=>0};const bad=criarSistemaEncontros({...opts,CreatureModel:broken});const created=await bad.criarEncontro(groupId);const params={...ctx,encounterId:created.encounter.encounterId,requestId:'paid-sphere',instrument:'ECLIPSE'};
 await assert.rejects(bad.sintonizar(params),/simulated-write-failure/);assert.equal((await Models.CreatureCollection.findOne(ctx)).inventory.eclipse,2);
 const good=criarSistemaEncontros({...opts,CreatureModel:Models.Creature});assert.equal((await good.sintonizar(params)).status,'CAPTURED');assert.equal((await good.sintonizar(params)).status,'REPLAYED');assert.equal((await Models.CreatureCollection.findOne(ctx)).inventory.eclipse,1);assert.equal(await Models.Creature.countDocuments({encounterId:params.encounterId}),1);
});
test('duas compras distintas disputam o mesmo saldo sem ficar negativo',{skip:new URL(testUri).port!=='27181'},async()=>{
 const {criarServicoEconomia}=require('../../../src/utils/games/tico-creatures/economia');const {resolverCarteiraCompra}=require('../../../src/utils/carteira');const Wallet=require('../../../src/models/CarteiraGrupo');const groupId='integration-wallet-race@g.us',ctx={ownerKey:OWNER,groupId};
 await Wallet.create({idWhatsApp:OWNER,idGrupo:groupId,gold:100});const svc=criarServicoEconomia({resolveWallet:(owner,group,opts)=>resolverCarteiraCompra(owner,group,{...opts,resolveIdentityContext:async()=>({id:OWNER,aliases:[OWNER]})})});
 const purchases=await Promise.all(['one','two'].map(requestId=>svc.comprarItem(ctx,{itemId:'racao',quantity:1,requestId})));assert.deepEqual(purchases.map(r=>r.status).sort(),['GOLD_INSUFICIENTE','PURCHASED']);assert.equal((await Wallet.findOne({idWhatsApp:OWNER,idGrupo:groupId})).gold,40);assert.equal((await svc.consultar(ctx)).inventory.racao,1);
});

test('comercio: expiracao preguiçosa libera criatura sem visitar o mercado',{skip:new URL(testUri).port!=='27181'},async()=>{
  const f=await marketFixture();
  await Models.CreatureTrade.updateOne({code:f.offer.code},{$set:{expiresAt:new Date(Date.now()-1000)}});
  const progress=require('../../../src/utils/games/tico-creatures/progressao-service').criarServicoProgressao();
  assert.equal((await progress.iniciarTreino({...f.ctx,creatureId:f.creature.creatureId})).status,'STARTED');
  assert.equal((await Models.CreatureTrade.findOne({code:f.offer.code})).state,'EXPIRED');
  assert.equal((await Models.Creature.findOne({creatureId:f.creature.creatureId})).commerceReservation,null);
  await assert.rejects(f.service.settle(f.buyer,f.offer.code),{code:'OFFER_UNAVAILABLE'});
});
test('comercio: dados alterados após oferta bloqueiam venda ou troca sem mover saldo ou propriedade',{skip:new URL(testUri).port!=='27181'},async()=>{
  const f=await marketFixture();
  await Models.Creature.updateOne({creatureId:f.creature.creatureId},{$set:{nickname:'NovoNome'},$inc:{progressionRevision:1}});
  assert.equal((await f.service.inspect(f.buyer,f.offer.code)).changed,true);
  await assert.rejects(f.service.settle(f.buyer,f.offer.code),{code:'OFFER_CHANGED'});
  assert.ok((await Wallet.find({idGrupo:f.groupId})).every(w=>w.gold===1000));
  await f.service.cancel(f.ctx,f.offer.code);
  const other=await Models.Creature.create(criaturaDados({...f.buyer,nickname:'Brisa'}));
  const swapped=await f.service.announce(f.ctx,{kind:'SWAP',creatureId:f.creature.creatureId,recipientKey:OPPONENT,requestedCreatureId:other.creatureId,requestId:'changed-swap'});
  assert.equal(swapped.requestedSnapshot.name,'Brisa');
  await Models.Creature.updateOne({creatureId:other.creatureId},{$set:{nickname:'BrisaNova'},$inc:{progressionRevision:1}});
  assert.equal((await f.service.inspect(f.buyer,swapped.code)).changed,true);
  await assert.rejects(f.service.settle(f.buyer,swapped.code),{code:'OFFER_CHANGED'});
  assert.equal((await Models.Creature.findOne({creatureId:f.creature.creatureId})).ownerKey,OWNER);
  assert.equal((await Models.Creature.findOne({creatureId:other.creatureId})).ownerKey,OPPONENT);
});

test('liga sazonal e temporada comum coexistem; pontos autoritativos, PN/LID, opt-in e pódio congelado',{skip:new URL(testUri).port!=='27181'},async()=>{
 const {createSeasonService,createCreatureSeasonService}=require('../../../src/services/tico-season-service');
 const Season=require('../../../src/models/groups/TicoSeason'), Participant=require('../../../src/models/groups/TicoSeasonParticipant'), Config=require('../../../src/models/GrupoConfig'), Daily=require('../../../src/models/DailyStreak');
 const {createAchievementService}=require('../../../src/services/tico-achievement-service');const {GroupPanelError}=require('../../../src/services/tico-group-panel-access');
 const a='5511555000001@s.whatsapp.net',alias='123456789012345@lid',b='5511555000002@s.whatsapp.net',c='5511555000003@s.whatsapp.net',bot='5511555000099@s.whatsapp.net',group='120363000888@g.us';
 const p1={id:a,aliases:[a,alias]},p2={id:b,aliases:[b]},p3={id:c,aliases:[c]};
 let clock=new Date('2026-12-29T12:00:00Z');const now=()=>new Date(clock);
 const identity=async id=>[p1,p2,p3].find(x=>x.aliases.includes(id))||{id,aliases:[id]};
 const meta={id:group,subject:'Liga isolada',participants:[{id:a,lid:alias,admin:'admin'},{id:b},{id:c},{id:bot,admin:'admin'}]};
 const sock={user:{id:bot},groupMetadata:async()=>meta};
 const access=async(_sock,g,p,opts={})=>{if(g!==group||![a,b,c].includes(p.id)||(opts.admin&&p.id!==a))throw new GroupPanelError(403,'Sem acesso.');return {metadata:meta};};
 const awards=createAchievementService({identity,now});
 const opts={now,identity,groupAccess:access,getPlan:async()=> 'full',resolveMappings:async()=>[{pn:a,lid:alias}],displayName:async id=>[a,alias].includes(id)?'Alice':id===b?'Bruno':'Carlos',awards,invalidate:()=>{}};
 await Promise.all([Season.init(),Participant.init(),Config.init(),Daily.init()]);
 const ordinary=createSeasonService(opts);
 let league=createCreatureSeasonService({...opts,isEnabled:async()=>true});
 const first=await ordinary.start(sock,group,p1,{name:'Comunidade',duration:7,requestId:'community',consent:true});
 const season=await league.start(sock,group,p1,{name:'Teralume',duration:7,requestId:'creatures',consent:true});
 const sRow=await Season.findOne({idGrupo:group,scope:'creatures'}).lean();
 const cRow=await Season.findOne({idGrupo:group,scope:'community'}).lean();
 assert.equal(sRow.activeSlot,2);assert.equal(cRow.activeSlot,1);
 const cfg=await Config.findOne({idGrupo:group});assert.equal(cfg.temporadaAtivaId,String(cRow._id));assert.equal(cfg.temporadaCriaturasAtivaId,String(sRow._id));
 await assert.rejects(league.start(sock,group,p2,{name:'Falha',duration:7,requestId:'noadmin',consent:true}),/Sem acesso/);
 await assert.rejects(league.start(sock,group,p1,{name:'Duplicada',duration:7,requestId:'duplicate',consent:true}),/Já existe/);
 await assert.rejects(ordinary.viewOwn(sock,p1,String(sRow._id)),/Temporada/);
 await assert.rejects(ordinary.leaveOwn(p1,String(sRow._id)),/Temporada/);
 await assert.rejects(league.join(sock,group,p1,first.code,true),/indisponível/);
 await assert.rejects(league.join(sock,group,p1,season.code,false),/Confirme/);
 await Promise.all([league.join(sock,group,p1,season.code,true),league.join(sock,group,p1,season.code,true)]);
 await league.join(sock,group,p2,season.code,true);
 assert.equal(await Participant.countDocuments({season:sRow._id,owner:a}),1);
 assert.equal(await ordinary.record({group,seasonId:String(sRow._id),actor:a,time:+clock,category:'messages',text:'mensagem valida'}),false);
 assert.equal(await league.record({group,seasonId:String(sRow._id),actor:a,time:+clock,category:'messages',text:'mensagem valida'}),false);
 const battle=(id,start,finish,extra={})=>({battleId:id,groupId:group,mode:'PVP',status:'FINISHED',activeSlot:false,endReason:'TEAM_DEFEATED',challengerKey:a,opponentKey:b,participantKeys:[a,b],winnerKey:a,outcome:'CHALLENGER_WIN',createdAt:new Date(start),finishedAt:new Date(finish),history:[{challengerAction:'MOVE',opponentAction:'MOVE'},{challengerAction:'MOVE',opponentAction:'MOVE'}],...extra});
 const exp=(id,start,finish,ownerKey=a)=>({expeditionId:id,requestId:id,groupId:group,ownerKey,creatureId:id,day:start.slice(0,10),routeId:'bosque',itemId:'racao',quantity:2,xp:10,startedAt:new Date(start),readyAt:new Date(finish),completedAt:new Date(finish),status:'COMPLETED',activeSlot:false});
 // Os documentos representam eventos terminais do motor existente, nunca mensagens ou parâmetros do jogador.
 await Models.CreatureBattle.collection.insertMany([
  battle('league-pvp1','2026-12-29T12:01:00Z','2026-12-29T12:10:00Z'),
  battle('league-pvp2','2026-12-29T12:12:00Z','2026-12-29T12:20:00Z',{challengerKey:alias,participantKeys:[alias,b],winnerKey:alias}),
  battle('league-boss1','2026-12-29T12:20:00Z','2026-12-29T12:30:00Z',{mode:'COOP',contributedKeys:[a,b]}),
  battle('league-boss-repeat','2026-12-29T12:31:00Z','2026-12-29T12:40:00Z',{mode:'PVE',participantKeys:[a],contributedKeys:[a]}),
  battle('league-nonparticipant','2026-12-29T12:41:00Z','2026-12-29T12:45:00Z',{mode:'PVE',challengerKey:c,winnerKey:c,participantKeys:[c],contributedKeys:[c]}),
  battle('league-boss2','2026-12-30T12:01:00Z','2026-12-30T12:10:00Z',{mode:'PVE',participantKeys:[a],contributedKeys:[a]}),
  battle('league-forfeit','2026-12-30T12:11:00Z','2026-12-30T12:15:00Z',{endReason:'SURRENDER'}),
 ]);
 await Models.CreatureExpedition.collection.insertMany([
   exp('league-exp1','2026-12-29T12:05:00Z','2026-12-29T12:35:00Z'),
   exp('league-exp3','2026-12-31T12:05:00Z','2026-12-31T12:35:00Z'),
 ]);
 clock=new Date('2026-12-31T14:00:00Z');
 await league.join(sock,group,p3,season.code,true);
 let view=await league.view(sock,group,p1);
 assert.equal(view.mine.points,10);assert.equal(view.mine.days,3);assert.equal(view.mine.division,'Explorador');
 assert.equal(view.rank[0].name,'Alice');assert.equal(view.rank[1].points,3);assert.equal(view.rank.length,2);
 assert.equal(JSON.stringify(view).includes(a),false);assert.equal(JSON.stringify(view).includes(alias),false);
 assert.equal((await league.view(sock,group,p3)).mine.points,0);
 league=createCreatureSeasonService({...opts,isEnabled:async()=>true});assert.equal((await league.view(sock,group,p1)).mine.points,10);
 // Histórico congela o pódio, concede título central e não invade temporada de comunidade.
 clock=new Date(+new Date(season.endAt)+60000);await league.tick(sock);assert.equal((await Season.findById(sRow._id)).status,'active');
 clock=new Date(+new Date(season.endAt)+180000);
 await Promise.all([league.tick(sock),createCreatureSeasonService({...opts,isEnabled:async()=>true}).tick(sock)]);
 await league.tick(sock);
 const finished=await Season.findById(sRow._id);assert.equal(finished.status,'finished');assert.equal(finished.finalRanks[0].points,10);assert.equal(finished.winners[0].rank,1);
 assert.equal((await Config.findOne({idGrupo:group})).temporadaAtivaId,String(cRow._id));assert.equal((await Config.findOne({idGrupo:group})).temporadaCriaturasAtivaId,null);
 await Models.CreatureBattle.collection.insertOne(battle('league-late','2027-01-01T12:00:00Z','2027-01-01T12:10:00Z',{mode:'PVE',participantKeys:[a],contributedKeys:[a]}));
 assert.equal((await league.view(sock,group,p1,season.code)).mine.points,10);
 const saved=await Daily.findOne({idWhatsApp:a});assert.equal(saved.achievements.filter(id=>id==='creature_season_champion').length,1);assert.equal(saved.achievements.filter(id=>id==='creature_league_participant').length,1);
 assert.ok(!((await Daily.findOne({idWhatsApp:b})).achievements||[]).includes('creature_season_top3'));
 // A saída após o encerramento oculta o participante sem reatribuir o título.
 await league.leave(group,p1,season.code);assert.equal((await league.view(sock,group,p2,season.code)).rank.some(r=>r.name==='Alice'),false);
 assert.equal((await Daily.findOne({idWhatsApp:a})).achievements.filter(id=>id==='creature_season_champion').length,1);
});

test('conquistas de captura e evolução não são transferidas com compra/doação',{skip:new URL(testUri).port!=='27181'},async()=>{
 const {createAchievementService}=require('../../../src/services/tico-achievement-service');
 const original='5511666000001@s.whatsapp.net',recipient='5511666000002@s.whatsapp.net',groupId='120363000889@g.us';
 await Models.Creature.create(criaturaDados({ownerKey:recipient,groupId,transferHistory:[{from:original,to:recipient,code:'transfer',at:new Date()}],evolutionHistory:[{fromFormId:'base',toFormId:'cendril-brasalto',source:'PROGRESSION',ownerKey:original}]}));
 const service=createAchievementService();
 const a=await service.evaluate({id:original,aliases:[original]}),b=await service.evaluate({id:recipient,aliases:[recipient]});
 assert.equal(a.achievements.find(x=>x.id==='criador').unlocked,true);
 assert.equal(a.achievements.find(x=>x.id==='criatura_evoluida').unlocked,true);
 assert.equal(b.achievements.find(x=>x.id==='criador').unlocked,false);
 assert.equal(b.achievements.find(x=>x.id==='criatura_evoluida').unlocked,false);
 await service.equip({id:original,aliases:[original]},'criatura_evoluida');
 assert.equal((await service.readTitle({id:original,aliases:[original]})).name,'Guardião Evolutivo');
});

test('migração Pets: arquivo verificado, idempotente e preservação sem modificar origem', async()=>{
 const {createLegacyMigration,canonicalSnapshot}=require('../../../src/utils/games/tico-creatures/migracao-pets');
 const {criarAcervo}=require('../../../src/utils/games/tico-creatures/acervo');
 const User=require('../../../src/models/Usuario');
 const db=mongoose.connection.db;
 const owner='5511010199999@s.whatsapp.net',alias='9910123456789@lid',other='5511010188888@s.whatsapp.net';
 const group='120399981818181818@g.us',another='120399981818181819@g.us';
 const pet={petId:'old-test-one',name:'Pet original',level:4,unknown:{date:new Date('2020-01-01T00:00:00Z')}};
 const wallet=db.collection(Wallet.collection.name),user=db.collection(User.collection.name);
 const first=await wallet.insertOne({idWhatsApp:owner,idGrupo:group,gold:77,pet,pets:[{...pet,level:5}],itensPets:{racao:3}});
 await wallet.insertOne({idWhatsApp:alias,idGrupo:group,gold:10,pets:[pet]});
 await wallet.insertOne({idWhatsApp:owner,idGrupo:another,pet:{...pet,name:'Outro grupo'}});
 await wallet.insertOne({idWhatsApp:other,idGrupo:group,pet:{...pet,name:'Outro dono'}});
 await user.insertOne({idWhatsApp:owner,pet:{...pet,name:'Pet global'}});
 const identity=async raw=>[alias,owner].includes(raw)?{id:owner,aliases:[owner,alias]}:{id:raw,aliases:[raw]};
 const service=createLegacyMigration({db,identity,isFrozen:()=>true});
 const initial=canonicalSnapshot(await wallet.findOne({_id:first.insertedId}));
 const dry=await service.dryRun();assert.equal(dry.written,false);assert.ok(dry.summary.aliasCandidateRows>=1);assert.ok(dry.summary.divergentCopies>=1);
 const runId='migration-fixture-lote9';assert.equal(await Models.LegacyPetArchive.countDocuments({runId}),0);
 await assert.rejects(createLegacyMigration({db,identity,isFrozen:()=>false}).apply(runId),{code:'FREEZE_REQUIRED'});
 const applied=await service.apply(runId);assert.equal(applied.verified,true);assert.equal(applied.manifestDigest,dry.manifestDigest);
 const rerun=await service.apply(runId);assert.equal(rerun.archiveCount,applied.archiveCount);
 assert.equal(canonicalSnapshot(await wallet.findOne({_id:first.insertedId})),initial);
 const acervo=criarAcervo({runId:()=>runId});
 const view=await acervo.consultar({id:owner,aliases:[owner,alias]},group);assert.equal(view.status,'OK');
 assert.equal(view.total,2);assert.ok(view.records.flatMap(r=>r.pets).every(p=>p.name==='Pet original'));
 const global=await acervo.consultar({id:owner,aliases:[owner,alias]},null);assert.equal(global.total,1);assert.equal(global.records[0].pets[0].name,'Pet global');
 const otherView=await acervo.consultar({id:other,aliases:[other]},group);assert.equal(otherView.total,1);assert.equal(otherView.records[0].pets[0].name,'Outro dono');
 await wallet.updateOne({_id:first.insertedId},{$set:{'pet.level':99}});
 await assert.rejects(service.verify(runId),{code:'SOURCE_DRIFT'});
 await wallet.updateOne({_id:first.insertedId},{$set:{'pet.level':4}});
 assert.equal((await service.verify(runId)).verified,true);
 await Models.LegacyPetArchive.updateOne({runId,sourceId:String(first.insertedId)},{$set:{snapshotCanonical:'{}'}});
 await assert.rejects(service.verify(runId),{code:'ARCHIVE_CORRUPT'});
});

test('Lote 10: telemetria persiste um minuto concorrente e não grava conteúdo',async()=>{
 const BotLog=require('../../../src/models/BotLog');
 const {createPilotTelemetry,ORIGIN}=require('../../../src/utils/games/tico-creatures/telemetria');
 await BotLog.createIndexes();
 const clock=Date.now();
 const meter=createPilotTelemetry({Model:BotLog,enabled:()=>true,clock:()=>clock,monotonic:()=>100});
 await Promise.all(Array.from({length:8},()=>meter.run({sock:{sendMessage:async()=>{}}},async c=>{meter.feedback('aviso');await c.sock.sendMessage('dado-ficticio-privado');return true;})));
 const rows=await BotLog.find({origem:ORIGIN}).lean();assert.equal(rows.length,1);
 assert.equal(rows[0].auditoriaCriaturas.samples,8);assert.equal(rows[0].auditoriaCriaturas.validationErrors,8);assert.doesNotMatch(JSON.stringify(rows),/dado-ficticio-privado/);
 const restarted=createPilotTelemetry({Model:BotLog,enabled:()=>true,clock:()=>clock});
 const read=await restarted.read(clock);assert.equal(read.coverageComplete,true);assert.equal(read.counts.samples,8);assert.equal(read.latencyP95Ms,50);
});
test('Lote 10: ensaio de backup BSON restaura fixture sem modificar a origem',async()=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{BSON}=require('mongodb');
 const {canonicalSnapshot,sha}=require('../../../src/utils/games/tico-creatures/migracao-pets');
 const db=mongoose.connection.db,source=db.collection('lote10_backup_source_fixture'),restored=db.collection('lote10_backup_restored_fixture');
 const raw={_id:new mongoose.Types.ObjectId(),idWhatsApp:OWNER,idGrupo:'120399900000009@g.us',gold:73,pet:{name:'original',level:4},pets:[{name:'original',unknown:new Date('2020-01-01T00:00:00Z')}],itensPets:{racao:4}};
 await source.insertOne(raw);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'tico-lote10-fixture-'));
 try{
  const before=await source.findOne({_id:raw._id},{promoteValues:false});
  const bytes=BSON.serialize(before),file=path.join(dir,'fixture.bson');await fs.writeFile(file,bytes,{flag:'wx'});
  const decoded=BSON.deserialize(await fs.readFile(file),{promoteValues:false});
  await restored.insertOne(decoded);
  const after=await restored.findOne({_id:raw._id},{promoteValues:false});
  assert.equal(sha(canonicalSnapshot(after)),sha(canonicalSnapshot(before)));
  assert.equal(sha(canonicalSnapshot(await source.findOne({_id:raw._id},{promoteValues:false}))),sha(canonicalSnapshot(before)));
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
