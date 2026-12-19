'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  isSubscriptionActive,
  createTicoCommunityRuntime,
} = require('../../../src/services/tico-vip-comunidade/runtime');

const now = new Date('2026-12-18T20:00:00.000Z');

function subscription(overrides = {}) {
  return {
    communityId: 'community-record-001',
    instanceId: 'community-001',
    status: 'active',
    expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    dedicatedNumber: '+5511999999999',
    ...overrides,
  };
}

function createFakeRuntimeData(records) {
  const calls = { connects: 0, modelFactories: 0, starts: [], stops: [] };
  const databaseManager = {
    async connect() {
      calls.connects += 1;
      return { name: 'tico_vip_comunidade' };
    },
  };
  const Model = {
    findOne(filter) {
      const record = records.find(item => {
        if (filter.communityId && item.communityId !== filter.communityId) return false;
        if (filter['groups.groupId'] &&
            !(item.groups || []).some(group => group.groupId === filter['groups.groupId'])) return false;
        if (filter.status && item.status !== filter.status) return false;
        if (filter.expiresAt?.$gt && !(new Date(item.expiresAt) > filter.expiresAt.$gt)) return false;
        if (filter.lastPaymentRequestId && item.lastPaymentRequestId !== filter.lastPaymentRequestId) return false;
        if (filter.lastFreeGroupTransferRequestId && item.lastFreeGroupTransferRequestId !== filter.lastFreeGroupTransferRequestId) return false;
        return true;
      }) || null;
      return { lean: async () => record };
    },
    find(filter) {
      const rows = records.filter(item =>
        (!filter.status || item.status === filter.status) &&
        (!filter.expiresAt?.$gt || new Date(item.expiresAt) > filter.expiresAt.$gt)
      );
      return {
        lean: async () => rows,
        select() {
          return { lean: async () => rows };
        },
      };
    },
    async findOneAndUpdate(filter, update) {
      const record = records.find(item => {
        if (filter.communityId && item.communityId !== filter.communityId) return false;
        if (filter.status && item.status !== filter.status) return false;
        if (filter.expiresAt?.$gt && !(new Date(item.expiresAt) > filter.expiresAt.$gt)) return false;
        if (filter.freeGroupTransferPendingRequestId &&
            item.freeGroupTransferPendingRequestId !== filter.freeGroupTransferPendingRequestId) return false;
        if (filter.$and) {
          for (const clause of filter.$and) {
            const [field, expected] = Object.entries(clause)[0] || [];
            if (field === '$or') {
              const matched = expected.some(condition => {
                const [key, value] = Object.entries(condition)[0] || [];
                if (value === null) return item[key] == null;
                if (value?.$exists === false) return item[key] === undefined;
                if (value?.$lte) return item[key] != null && new Date(item[key]) <= value.$lte;
                return item[key] === value;
              });
              if (!matched) return false;
            }
          }
        }
        return true;
      }) || null;
      if (!record) return null;
      Object.assign(record, update.$set || {});
      for (const key of Object.keys(update.$unset || {})) delete record[key];
      return record;
    },
  };
  const modelFactory = connection => {
    calls.modelFactories += 1;
    assert.equal(connection.name, 'tico_vip_comunidade');
    return Model;
  };

  const running = new Map();
  const instanceManager = {
    start(instanceId) {
      calls.starts.push(instanceId);
      if (running.has(instanceId)) {
        return { started: false, reason: 'ALREADY_RUNNING', instanceId };
      }
      running.set(instanceId, { instanceId, state: 'running' });
      return { started: true, instanceId, state: 'starting' };
    },
    stop(instanceId) {
      calls.stops.push(instanceId);
      running.delete(instanceId);
      return { stopped: true, instanceId };
    },
    list() {
      return [...running.values()];
    },
  };

  return {
    calls,
    databaseManager,
    instanceManager,
    modelFactory,
    running,
  };
}

test('considera ativa somente assinatura vigente com instanceId válido', () => {
  assert.equal(isSubscriptionActive(subscription(), now), true);
  assert.equal(isSubscriptionActive(subscription({ status: 'suspended' }), now), false);
  assert.equal(isSubscriptionActive(subscription({ expiresAt: now }), now), false);
  assert.equal(isSubscriptionActive(subscription({ instanceId: '' }), now), false);
  assert.equal(isSubscriptionActive(null, now), false);
});

test('provisiona apenas a instância pertencente a uma assinatura ativa', async () => {
  const data = createFakeRuntimeData([
    subscription(),
    subscription({
      communityId: 'community-record-expired',
      instanceId: 'community-expired',
      expiresAt: new Date('2026-12-17T20:00:00.000Z'),
    }),
  ]);
  const runtime = createTicoCommunityRuntime({
    ...data,
    now: () => now,
  });

  const active = await runtime.provisionCommunity('community-record-001');
  const expired = await runtime.provisionCommunity('community-record-expired');
  const missing = await runtime.provisionCommunity('missing');

  assert.equal(active.started, true);
  assert.equal(active.instanceId, 'community-001');
  assert.deepEqual(expired, {
    started: false,
    reason: 'INACTIVE_SUBSCRIPTION',
    communityId: 'community-record-expired',
    instanceId: 'community-expired',
  });
  assert.deepEqual(missing, { started: false, reason: 'SUBSCRIPTION_NOT_FOUND' });
  assert.deepEqual(data.calls.starts, ['community-001']);
});

test('sincroniza assinaturas vigentes, inicia processos e encerra os sem direito ativo', async () => {
  const data = createFakeRuntimeData([
    subscription(),
    subscription({
      communityId: 'community-record-002',
      instanceId: 'community-002',
    }),
    subscription({
      communityId: 'community-record-suspended',
      instanceId: 'community-suspended',
      status: 'suspended',
    }),
  ]);
  data.running.set('community-old', { instanceId: 'community-old', state: 'running' });
  data.running.set('community-suspended', { instanceId: 'community-suspended', state: 'running' });

  const runtime = createTicoCommunityRuntime({
    ...data,
    now: () => now,
  });
  const result = await runtime.synchronizeActiveCommunities();

  assert.equal(result.activeSubscriptions, 2);
  assert.deepEqual(data.calls.stops, ['community-old', 'community-suspended']);
  assert.deepEqual(data.calls.starts, ['community-001', 'community-002']);
  assert.deepEqual(
    runtime.listInstances().map(item => item.instanceId).sort(),
    ['community-001', 'community-002']
  );
  assert.equal(data.calls.connects, 1);
  assert.equal(data.calls.modelFactories, 1);
});

test('usa uma única conexão/modelo secundário ao provisionar e sincronizar em sequência', async () => {
  const data = createFakeRuntimeData([subscription()]);
  const runtime = createTicoCommunityRuntime({
    ...data,
    now: () => now,
  });

  await runtime.provisionCommunity('community-record-001');
  await runtime.synchronizeActiveCommunities();
  await runtime.stopCommunity('community-record-001');

  assert.equal(data.calls.connects, 1);
  assert.equal(data.calls.modelFactories, 1);
  assert.deepEqual(data.calls.starts, ['community-001', 'community-001']);
  assert.deepEqual(data.calls.stops, ['community-001']);
});

test('recusa inicialização sem gerenciadores válidos', () => {
  assert.throws(() => createTicoCommunityRuntime(), /banco secundário/);
  assert.throws(() => createTicoCommunityRuntime({
    databaseManager: { connect: async () => ({}) },
  }), /gerenciador de instâncias válido/);
});


test('não provisiona assinatura ativa antes do cadastro do número dedicado', async () => {
  const data = createFakeRuntimeData([
    subscription({ dedicatedNumber: null }),
  ]);
  const runtime = createTicoCommunityRuntime({ ...data, now: () => now });

  const result = await runtime.provisionCommunity('community-record-001');
  assert.deepEqual(result, {
    started: false,
    reason: 'DEDICATED_NUMBER_NOT_CONFIGURED',
    communityId: 'community-record-001',
    instanceId: 'community-001',
  });
  assert.deepEqual(data.calls.starts, []);
});

test('não sincroniza instâncias sem número e informa quantas aguardam a aquisição', async () => {
  const data = createFakeRuntimeData([
    subscription(),
    subscription({
      communityId: 'community-record-waiting',
      instanceId: 'community-waiting',
      dedicatedNumber: null,
    }),
  ]);
  data.running.set('community-waiting', {
    instanceId: 'community-waiting',
    state: 'running',
  });
  const runtime = createTicoCommunityRuntime({ ...data, now: () => now });

  const result = await runtime.synchronizeActiveCommunities();
  assert.equal(result.activeSubscriptions, 1);
  assert.equal(result.waitingForDedicatedNumber, 1);
  assert.deepEqual(data.calls.starts, ['community-001']);
  assert.deepEqual(data.calls.stops, ['community-waiting']);
});

test('busca assinatura ativa por grupo apenas quando o número dedicado existe', async () => {
  const linked = subscription({
    groups: [{ groupId: '120363000000000001@g.us' }],
  });
  const data = createFakeRuntimeData([
    linked,
    subscription({
      communityId: 'community-no-number',
      instanceId: 'community-no-number',
      groups: [{ groupId: '120363000000000002@g.us' }],
      dedicatedNumber: null,
    }),
  ]);
  const runtime = createTicoCommunityRuntime({ ...data, now: () => now });

  const eligible = await runtime.getActiveCommunitySubscriptionForGroup(
    '120363000000000001@g.us'
  );
  const waiting = await runtime.getActiveCommunitySubscriptionForGroup(
    '120363000000000002@g.us'
  );

  assert.equal(eligible.communityId, 'community-record-001');
  assert.equal(waiting, null);
});

test('lista somente assinaturas comunitárias ativas com número dedicado válido', async () => {
  const data = createFakeRuntimeData([
    subscription(),
    subscription({
      communityId: 'community-no-number',
      instanceId: 'community-no-number',
      dedicatedNumber: null,
    }),
    subscription({
      communityId: 'community-expired',
      instanceId: 'community-expired',
      status: 'expired',
    }),
  ]);
  const runtime = createTicoCommunityRuntime({ ...data, now: () => now });

  const rows = await runtime.listActiveCommunitySubscriptions();
  assert.deepEqual(rows.map(item => item.communityId), ['community-record-001']);
});

test('reserva uma transferência comunitária gratuita por vez e libera novamente após 7 dias', async () => {
  const current = subscription({
    communityId: 'COM-AB12CD34',
    lastFreeGroupTransferAt: null,
    lastFreeGroupTransferRequestId: null,
    freeGroupTransferPendingRequestId: null,
  });
  const data = createFakeRuntimeData([current]);
  const runtime = createTicoCommunityRuntime({ ...data, now: () => now });
  const requestId = 'TK-FREE1234';

  const first = await runtime.reserveFreeGroupTransfer({
    communityId: current.communityId,
    requestId,
    reservedAt: now,
  });
  assert.equal(first.reserved, true);
  assert.equal(current.freeGroupTransferPendingRequestId, requestId);

  const duplicate = await runtime.reserveFreeGroupTransfer({
    communityId: current.communityId,
    requestId: 'TK-FREE5678',
    reservedAt: now,
  });
  assert.equal(duplicate.reserved, false);
  assert.equal(duplicate.reason, 'TRANSFER_PENDING');

  const completed = await runtime.completeFreeGroupTransfer({
    communityId: current.communityId,
    requestId,
    completedAt: now,
  });
  assert.equal(completed.completed, true);
  assert.equal(current.lastFreeGroupTransferRequestId, requestId);
  assert.equal(current.lastFreeGroupTransferAt.getTime(), now.getTime());
  assert.equal(current.freeGroupTransferPendingRequestId, undefined);

  const retry = await runtime.completeFreeGroupTransfer({
    communityId: current.communityId,
    requestId,
    completedAt: now,
  });
  assert.equal(retry.completed, true);
  assert.equal(retry.idempotent, true);

  const blocked = await runtime.reserveFreeGroupTransfer({
    communityId: current.communityId,
    requestId: 'TK-NEXT1234',
    reservedAt: now,
  });
  assert.equal(blocked.reserved, false);
  assert.equal(blocked.reason, 'WEEKLY_LIMIT');
  assert.equal(blocked.nextAvailableAt.getTime(), now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const available = await runtime.reserveFreeGroupTransfer({
    communityId: current.communityId,
    requestId: 'TK-NEXT1234',
    reservedAt: nextWeek,
  });
  assert.equal(available.reserved, true);

  const released = await runtime.releaseFreeGroupTransferReservation({
    communityId: current.communityId,
    requestId: 'TK-NEXT1234',
  });
  assert.equal(released.released, true);
  assert.equal(current.freeGroupTransferPendingRequestId, undefined);
});

test('renovação comunitária por vários meses estende o vencimento e mantém a mensalidade unitária', async () => {
  const current = subscription({
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    dedicatedNumber: null,
    amountCents: 1190,
    originalAmountCents: 1990,
  });
  let stored = { ...current };
  const databaseManager = { connect: async () => ({ name: 'tico_vip_comunidade' }) };
  const Model = {
    findOne(filter) {
      if (filter.lastPaymentRequestId) {
        return { lean: async () => stored.lastPaymentRequestId === filter.lastPaymentRequestId ? stored : null };
      }
      if (filter.communityId) {
        return { lean: async () => stored.communityId === filter.communityId ? stored : null };
      }
      return { lean: async () => null };
    },
    findOneAndUpdate: async (filter, update) => {
      stored = { ...stored, ...update.$set };
      return stored;
    },
  };
  const instanceManager = {
    start: () => { throw new Error('A instância não deve iniciar sem número dedicado.'); },
    stop: () => ({ stopped: true }),
    list: () => [],
  };
  const runtime = createTicoCommunityRuntime({
    databaseManager,
    instanceManager,
    modelFactory: () => Model,
    now: () => now,
  });
  const input = {
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    ownerJid: '5511999999999@s.whatsapp.net',
    ownerAliases: ['5511999999999@s.whatsapp.net'],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    amountCents: 1190,
    originalAmountCents: 1990,
    durationMonths: 12,
    campaign: 'christmas',
    paymentRequestId: 'TK-1234ABCD',
  };

  const first = await runtime.activateCommunitySubscription(input);
  const expectedExpiry = new Date('2028-01-18T20:00:00.000Z');
  assert.equal(first.subscription.amountCents, 1190);
  assert.equal(first.subscription.originalAmountCents, 1990);
  assert.equal(first.subscription.durationMonths, 12);
  assert.equal(new Date(first.subscription.expiresAt).toISOString(), expectedExpiry.toISOString());
  assert.equal(first.provisioning.reason, 'DEDICATED_NUMBER_NOT_CONFIGURED');

  const retry = await runtime.activateCommunitySubscription(input);
  assert.equal(retry.idempotent, true);
  assert.equal(new Date(retry.subscription.expiresAt).toISOString(), expectedExpiry.toISOString());
});
