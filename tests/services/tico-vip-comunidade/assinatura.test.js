'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  addCalendarMonths,
  createTicoCommunityRuntime,
} = require('../../../src/services/tico-vip-comunidade/runtime');

const now = new Date('2026-12-18T20:00:00.000Z');

function subscription(overrides = {}) {
  return {
    communityId: 'community-record-001',
    instanceId: 'community-001',
    status: 'active',
    expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    ...overrides,
  };
}
function createMutableCommunityRuntimeData(seed = []) {
  const records = seed.map(item => ({ ...item }));
  const calls = { starts: [], stops: [], connects: 0, modelFactories: 0 };
  const running = new Set();
  const Model = {
    findOne(filter) {
      const record = records.find(item =>
        (filter.communityId && item.communityId === filter.communityId) ||
        (filter.lastPaymentRequestId && item.lastPaymentRequestId === filter.lastPaymentRequestId)
      ) || null;
      return { lean: async () => record ? { ...record } : null };
    },
    find(filter = {}) {
      let rows = records;
      if (filter.status) rows = rows.filter(item => item.status === filter.status);
      if (filter.expiresAt?.$gt) rows = rows.filter(item => new Date(item.expiresAt) > filter.expiresAt.$gt);
      if (filter.$or) {
        rows = rows.filter(item => filter.$or.some(clause =>
          (clause.ownerJid?.$in || []).includes(item.ownerJid) ||
          (clause.ownerAliases?.$in || []).some(alias => (item.ownerAliases || []).includes(alias))
        ));
      }
      return { lean: async () => rows.map(item => ({ ...item })) };
    },
    async findOneAndUpdate(filter, update, options = {}) {
      const record = records.find(item =>
        (filter.communityId && item.communityId === filter.communityId) ||
        (filter._id && item._id === filter._id)
      );
      if (!record && !options.upsert && !filter.communityId) return null;
      if (record) {
        if (filter.status && record.status !== filter.status) return null;
        if (filter.expiresAt?.$lte && new Date(record.expiresAt) > filter.expiresAt.$lte) return null;
        if (filter.reminderForExpiry?.$ne &&
            record.reminderForExpiry?.getTime?.() === filter.reminderForExpiry.$ne.getTime()) return null;
        Object.assign(record, update.$set || {});
        return { ...record };
      }
      const created = { ...(update.$setOnInsert || {}), ...(update.$set || {}) };
      records.push(created);
      return { ...created };
    },
  };
  const databaseManager = {
    async connect() {
      calls.connects += 1;
      return { name: 'tico_vip_comunidade' };
    },
  };
  const modelFactory = connection => {
    calls.modelFactories += 1;
    assert.equal(connection.name, 'tico_vip_comunidade');
    return Model;
  };
  const instanceManager = {
    start(instanceId) {
      calls.starts.push(instanceId);
      if (running.has(instanceId)) return { started: false, reason: 'ALREADY_RUNNING', instanceId };
      running.add(instanceId);
      return { started: true, instanceId, state: 'starting' };
    },
    stop(instanceId) {
      calls.stops.push(instanceId);
      running.delete(instanceId);
      return { stopped: true, instanceId };
    },
    list() {
      return [...running].map(instanceId => ({ instanceId, state: 'running' }));
    },
  };
  return { records, calls, databaseManager, modelFactory, instanceManager };
}

test('calcula duração mensal preservando o dia quando o mês seguinte é mais curto', () => {
  const { addCalendarMonths } = require('../../../src/services/tico-vip-comunidade/runtime');
  const result = addCalendarMonths(new Date('2026-01-31T12:30:00.000Z'), 1);
  assert.equal(result.toISOString(), '2026-02-28T12:30:00.000Z');
});

test('aprovação cria a assinatura comunitária no banco compartilhado e inicia a instância', async () => {
  const data = createMutableCommunityRuntimeData();
  const runtime = createTicoCommunityRuntime({ ...data, now: () => now });
  const result = await runtime.activateCommunitySubscription({
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    ownerJid: '5511999999999@s.whatsapp.net',
    ownerAliases: ['5511999999999@s.whatsapp.net'],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    amountCents: 1190,
    originalAmountCents: 1990,
    durationMonths: 1,
    campaign: 'christmas',
    paymentRequestId: 'TK-AB12CD34',
  });

  assert.equal(result.subscription.communityId, 'COM-AB12CD34');
  assert.equal(result.subscription.instanceId, 'community-ab12cd34');
  assert.equal(result.subscription.status, 'active');
  assert.equal(result.subscription.amountCents, 1190);
  assert.equal(result.subscription.originalAmountCents, 1990);
  assert.equal(result.subscription.durationMonths, 1);
  assert.equal(result.subscription.campaign, 'christmas');
  assert.equal(result.subscription.expiresAt.toISOString(), '2027-01-18T20:00:00.000Z');
  assert.deepEqual(result.provisioning, {
    started: false,
    reason: 'DEDICATED_NUMBER_NOT_CONFIGURED',
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
  });
  assert.deepEqual(data.calls.starts, []);
  assert.equal(data.calls.connects, 1);
  assert.equal(data.calls.modelFactories, 1);
});

test('repetir a mesma aprovação comunitária não estende a assinatura duas vezes', async () => {
  const data = createMutableCommunityRuntimeData();
  let clock = new Date('2026-12-18T20:00:00.000Z');
  const runtime = createTicoCommunityRuntime({ ...data, now: () => clock });
  const values = {
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    ownerJid: '5511999999999@s.whatsapp.net',
    amountCents: 1190,
    originalAmountCents: 1990,
    durationMonths: 1,
    paymentRequestId: 'TK-AB12CD34',
  };
  const first = await runtime.activateCommunitySubscription(values);
  const originalExpiry = first.subscription.expiresAt.getTime();
  clock = new Date('2026-12-19T20:00:00.000Z');
  const second = await runtime.activateCommunitySubscription(values);

  assert.equal(second.idempotent, true);
  assert.equal(second.subscription.expiresAt.getTime(), originalExpiry);
  assert.equal(data.records.length, 1);
  assert.deepEqual(data.calls.starts, []);
});

test('renovação comunitária acrescenta um mês ao vencimento vigente', async () => {
  const data = createMutableCommunityRuntimeData();
  const runtime = createTicoCommunityRuntime({ ...data, now: () => now });
  await runtime.activateCommunitySubscription({
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    ownerJid: '5511999999999@s.whatsapp.net',
    amountCents: 1190,
    originalAmountCents: 1990,
    durationMonths: 1,
    paymentRequestId: 'TK-AB12CD34',
  });
  const renewed = await runtime.activateCommunitySubscription({
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    ownerJid: '5511999999999@s.whatsapp.net',
    amountCents: 1190,
    originalAmountCents: 1990,
    durationMonths: 1,
    paymentRequestId: 'TK-EF56AB78',
  });

  assert.equal(renewed.idempotent, false);
  assert.equal(renewed.subscription.expiresAt.toISOString(), '2027-02-18T20:00:00.000Z');
  assert.equal(data.records.length, 1);
  assert.equal(data.records[0].lastPaymentRequestId, 'TK-EF56AB78');
});

test('consulta assinaturas comunitárias apenas pelos aliases do responsável', async () => {
  const data = createMutableCommunityRuntimeData([
    subscription({
      communityId: 'COM-AB12CD34',
      ownerJid: '5511999999999@s.whatsapp.net',
      ownerAliases: ['5511999999999@s.whatsapp.net'],
    }),
    subscription({
      communityId: 'COM-OTHER001',
      instanceId: 'community-other001',
      ownerJid: '5511888888888@s.whatsapp.net',
      ownerAliases: ['5511888888888@s.whatsapp.net'],
    }),
  ]);
  const runtime = createTicoCommunityRuntime({ ...data, now: () => now });
  const rows = await runtime.listCommunitySubscriptionsForOwner({
    aliases: ['5511999999999@s.whatsapp.net'],
  });
  assert.deepEqual(rows.map(item => item.communityId), ['COM-AB12CD34']);
});

test('manutenção envia um lembrete único e encerra instância após o vencimento', async () => {
  const expiring = subscription({
    _id: 'community-expiring',
    communityId: 'COM-EXPIRING1',
    instanceId: 'community-expiring1',
    ownerJid: '5511999999999@s.whatsapp.net',
    expiresAt: new Date('2026-12-20T20:00:00.000Z'),
    reminderForExpiry: null,
  });
  const data = createMutableCommunityRuntimeData([expiring]);
  const runtime = createTicoCommunityRuntime({ ...data, now: () => now });
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const first = await runtime.processSubscriptionMaintenance(sock, now);
  const second = await runtime.processSubscriptionMaintenance(sock, now);

  assert.deepEqual(first.reminded, ['COM-EXPIRING1']);
  assert.deepEqual(second.reminded, []);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /LEMBRETE DE RENOVAÇÃO/);

  const expiredAt = new Date('2026-12-21T20:00:00.000Z');
  const expired = await runtime.processSubscriptionMaintenance(sock, expiredAt);
  assert.deepEqual(expired.expired, ['COM-EXPIRING1']);
  assert.equal(data.records[0].status, 'expired');
  assert.deepEqual(data.calls.stops, ['community-expiring1']);
  assert.equal(sent.length, 2);
  assert.match(sent[1][1].text, /ASSINATURA VENCIDA/);
});


test('não expira a comunidade enquanto a renovação aguarda conferência manual', async () => {
  const pending = subscription({
    _id: 'community-pending-review',
    communityId: 'COM-PENDING01',
    instanceId: 'community-pending01',
    expiresAt: new Date('2026-12-17T20:00:00.000Z'),
  });
  const data = createMutableCommunityRuntimeData([pending]);
  const runtime = createTicoCommunityRuntime({ ...data, now: () => now });
  const sent = [];
  const result = await runtime.processSubscriptionMaintenance(
    { sendMessage: async (...args) => sent.push(args) },
    now,
    async record => record.communityId === 'COM-PENDING01',
  );

  assert.deepEqual(result.expired, []);
  assert.equal(data.records[0].status, 'active');
  assert.deepEqual(data.calls.stops, []);
  assert.equal(sent.length, 0);
});
