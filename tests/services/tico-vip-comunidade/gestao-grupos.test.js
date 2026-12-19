'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  createCommunityGroupManager,
} = require('../../../src/services/tico-vip-comunidade/gestao-grupos');

const now = new Date('2026-12-18T20:00:00.000Z');
const ownerJid = '5511999999999@s.whatsapp.net';
const otherJid = '5511888888888@s.whatsapp.net';
const groupA = '120363000000000001@g.us';
const groupB = '120363000000000002@g.us';
const groupC = '120363000000000003@g.us';
const parentA = '120363900000000001@g.us';
const parentB = '120363900000000002@g.us';

function createManager(seed = []) {
  const records = seed.map(item => ({ __v: 0, groups: [], ...item }));
  const calls = { connects: 0, modelFactories: 0, updates: 0 };
  const Model = {
    findOne(filter = {}) {
      let record = records.find(item => {
        if (typeof filter.communityId === 'string' && item.communityId !== filter.communityId) return false;
        if (filter.communityId?.$ne && item.communityId === filter.communityId.$ne) return false;
        if (filter['groups.groupId'] &&
            !(item.groups || []).some(group => group.groupId === filter['groups.groupId'])) return false;
        if (filter.lastPaymentRequestId && item.lastPaymentRequestId !== filter.lastPaymentRequestId) return false;
        return true;
      }) || null;
      return { lean: async () => record ? { ...record, groups: [...(record.groups || [])] } : null };
    },
    find(filter = {}) {
      const aliases = new Set([
        ...(filter.$or?.[0]?.ownerJid?.$in || []),
        ...(filter.$or?.[1]?.ownerAliases?.$in || []),
      ]);
      return { lean: async () => records
        .filter(item => aliases.has(item.ownerJid) || (item.ownerAliases || []).some(id => aliases.has(id)))
        .map(item => ({ ...item, groups: [...(item.groups || [])] })) };
    },
    async findOneAndUpdate(filter, update) {
      const record = records.find(item =>
        item.communityId === filter.communityId &&
        Number(item.__v || 0) === Number(filter.__v || 0) &&
        item.status === filter.status &&
        item.freeGroupTransferPendingRequestId === filter.freeGroupTransferPendingRequestId &&
        new Date(item.expiresAt) > filter.expiresAt.$gt
      );
      if (!record) return null;
      Object.assign(record, update.$set || {});
      for (const key of Object.keys(update.$unset || {})) delete record[key];
      record.__v = Number(record.__v || 0) + Number(update.$inc?.__v || 0);
      calls.updates += 1;
      return { ...record, groups: [...record.groups] };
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
  return {
    records,
    calls,
    manager: createCommunityGroupManager({
      databaseManager,
      modelFactory,
      now: () => now,
    }),
  };
}

function activeSubscription(overrides = {}) {
  return {
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    ownerJid,
    ownerAliases: [ownerJid],
    status: 'active',
    expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    groups: [],
    whatsappCommunityId: null,
    ...overrides,
  };
}

test('vincula grupo a uma comunidade WhatsApp e persiste o nome da comunidade', async () => {
  const data = createManager([activeSubscription()]);
  const result = await data.manager.addGroup({
    communityId: 'COM-AB12CD34',
    identity: { aliases: [ownerJid] },
    groupId: groupA,
    groupName: 'Grupo A',
    parentCommunityId: parentA,
    parentCommunityName: 'Comunidade A',
  });

  assert.equal(result.ok, true);
  assert.equal(result.subscription.groups.length, 1);
  assert.equal(result.subscription.groups[0].groupId, groupA);
  assert.equal(result.subscription.whatsappCommunityId, parentA);
  assert.equal(result.subscription.whatsappCommunityName, 'Comunidade A');
  assert.equal(data.calls.updates, 1);
});

test('permite no máximo dois grupos e mantém ambos na mesma comunidade WhatsApp', async () => {
  const data = createManager([activeSubscription()]);
  const identity = { aliases: [ownerJid] };
  await data.manager.addGroup({
    communityId: 'COM-AB12CD34', identity, groupId: groupA,
    parentCommunityId: parentA, parentCommunityName: 'Comunidade A',
  });
  const second = await data.manager.addGroup({
    communityId: 'COM-AB12CD34', identity, groupId: groupB,
    parentCommunityId: parentA, parentCommunityName: 'Comunidade A',
  });
  const third = await data.manager.addGroup({
    communityId: 'COM-AB12CD34', identity, groupId: groupC,
    parentCommunityId: parentA, parentCommunityName: 'Comunidade A',
  });

  assert.equal(second.ok, true);
  assert.equal(second.subscription.groups.length, 2);
  assert.equal(third.ok, false);
  assert.equal(third.reason, 'LIMITE_DE_GRUPOS_ATINGIDO');
});

test('recusa vincular o segundo grupo a outra comunidade WhatsApp', async () => {
  const data = createManager([activeSubscription({
    groups: [{ groupId: groupA, groupName: 'Grupo A' }],
    whatsappCommunityId: parentA,
    whatsappCommunityName: 'Comunidade A',
  })]);
  const result = await data.manager.addGroup({
    communityId: 'COM-AB12CD34',
    identity: { aliases: [ownerJid] },
    groupId: groupB,
    parentCommunityId: parentB,
    parentCommunityName: 'Comunidade B',
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'DIFFERENT_WHATSAPP_COMMUNITY');
  assert.equal(data.records[0].groups.length, 1);
});

test('não permite vincular o mesmo grupo a duas assinaturas de clientes diferentes', async () => {
  const data = createManager([
    activeSubscription({
      communityId: 'COM-AB12CD34',
      groups: [{ groupId: groupA, groupName: 'Grupo A' }],
      whatsappCommunityId: parentA,
    }),
    activeSubscription({
      communityId: 'COM-EF56AB78',
      instanceId: 'community-ef56ab78',
      ownerJid: otherJid,
      ownerAliases: [otherJid],
    }),
  ]);
  const result = await data.manager.addGroup({
    communityId: 'COM-EF56AB78',
    identity: { aliases: [otherJid] },
    groupId: groupA,
    parentCommunityId: parentA,
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'GROUP_ALREADY_LINKED');
});

test('somente o responsável titular ou um alias oficial pode vincular grupos', async () => {
  const data = createManager([activeSubscription()]);
  const result = await data.manager.addGroup({
    communityId: 'COM-AB12CD34',
    identity: { aliases: [otherJid] },
    groupId: groupA,
    parentCommunityId: parentA,
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'NOT_OWNER');
  assert.equal(data.calls.updates, 0);
});

test('não permite alterar grupos de assinatura vencida ou suspensa', async () => {
  const expired = activeSubscription({ status: 'expired' });
  const data = createManager([expired]);
  const result = await data.manager.addGroup({
    communityId: 'COM-AB12CD34',
    identity: { aliases: [ownerJid] },
    groupId: groupA,
    parentCommunityId: parentA,
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'ASSINATURA_INATIVA');
});

test('remove um grupo solicitado pelo responsável sem remover o outro', async () => {
  const data = createManager([activeSubscription({
    groups: [
      { groupId: groupA, groupName: 'Grupo A' },
      { groupId: groupB, groupName: 'Grupo B' },
    ],
    whatsappCommunityId: parentA,
    whatsappCommunityName: 'Comunidade A',
  })]);
  const result = await data.manager.removeGroup({
    communityId: 'COM-AB12CD34',
    identity: { aliases: [ownerJid] },
    groupId: groupA,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.subscription.groups.map(group => group.groupId), [groupB]);
  assert.equal(result.subscription.whatsappCommunityId, parentA);
});

test('transfere uma vaga comunitária para outro grupo da mesma Comunidade sem ultrapassar o limite', async () => {
  const data = createManager([activeSubscription({
    groups: [
      { groupId: groupA, groupName: 'Grupo A' },
      { groupId: groupB, groupName: 'Grupo B' },
    ],
    whatsappCommunityId: parentA,
    whatsappCommunityName: 'Comunidade A',
    freeGroupTransferPendingRequestId: 'TK-FREE1234',
  })]);
  const result = await data.manager.transferGroup({
    communityId: 'COM-AB12CD34',
    identity: { aliases: [ownerJid] },
    originGroupId: groupA,
    destinationGroupId: groupC,
    groupName: 'Grupo C',
    parentCommunityId: parentA,
    parentCommunityName: 'Comunidade A',
    requestId: 'TK-FREE1234',
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.subscription.groups.map(group => group.groupId), [groupC, groupB]);
  assert.equal(result.subscription.freeGroupTransferPendingRequestId, undefined);
  assert.equal(result.subscription.lastFreeGroupTransferRequestId, 'TK-FREE1234');
  assert.equal(result.subscription.lastFreeGroupTransferAt.getTime(), now.getTime());
});

test('transfere apenas quando o pedido possui a reserva semanal correspondente', async () => {
  const data = createManager([activeSubscription({
    groups: [{ groupId: groupA, groupName: 'Grupo A' }],
    whatsappCommunityId: parentA,
    freeGroupTransferPendingRequestId: 'TK-OTHER1234',
  })]);
  const result = await data.manager.transferGroup({
    communityId: 'COM-AB12CD34',
    identity: { aliases: [ownerJid] },
    originGroupId: groupA,
    destinationGroupId: groupC,
    parentCommunityId: parentA,
    requestId: 'TK-FREE1234',
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'RESERVATION_MISMATCH');
  assert.deepEqual(data.records[0].groups.map(group => group.groupId), [groupA]);
});

test('reconhece uma transferência comunitária já executada pelo mesmo pedido', async () => {
  const data = createManager([activeSubscription({
    groups: [{ groupId: groupC, groupName: 'Grupo C' }],
    whatsappCommunityId: parentA,
    lastFreeGroupTransferRequestId: 'TK-FREE1234',
  })]);
  const result = await data.manager.transferGroup({
    communityId: 'COM-AB12CD34',
    identity: { aliases: [ownerJid] },
    originGroupId: groupA,
    destinationGroupId: groupC,
    parentCommunityId: parentA,
    requestId: 'TK-FREE1234',
  });

  assert.equal(result.ok, true);
  assert.equal(result.idempotent, true);
});

test('lista apenas comunidades pertencentes à identidade consultada', async () => {
  const data = createManager([
    activeSubscription(),
    activeSubscription({
      communityId: 'COM-OTHER001',
      instanceId: 'community-other001',
      ownerJid: otherJid,
      ownerAliases: [otherJid],
    }),
  ]);
  const rows = await data.manager.listOwnedSubscriptions({ aliases: [ownerJid] });
  assert.deepEqual(rows.map(item => item.communityId), ['COM-AB12CD34']);
});

test('rejeita vincular grupos quando a comunidade WhatsApp de origem não foi informada', async () => {
  const data = createManager([activeSubscription()]);
  const result = await data.manager.addGroup({
    communityId: 'COM-AB12CD34',
    identity: { aliases: [ownerJid] },
    groupId: groupA,
    parentCommunityId: null,
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'GRUPO_INVALIDO');
});


test('ao remover o último grupo, limpa o vínculo com a Comunidade do WhatsApp', async () => {
  const data = createManager([activeSubscription({
    groups: [{ groupId: groupA, groupName: 'Grupo A' }],
    whatsappCommunityId: parentA,
    whatsappCommunityName: 'Comunidade A',
  })]);
  const result = await data.manager.removeGroup({
    communityId: 'COM-AB12CD34',
    identity: { aliases: [ownerJid] },
    groupId: groupA,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.subscription.groups, []);
  assert.equal(result.subscription.whatsappCommunityId, null);
  assert.equal(result.subscription.whatsappCommunityName, null);
});

test('permite associar uma nova Comunidade do WhatsApp após remover todos os grupos', async () => {
  const data = createManager([activeSubscription({
    groups: [{ groupId: groupA, groupName: 'Grupo A' }],
    whatsappCommunityId: parentA,
    whatsappCommunityName: 'Comunidade A',
  })]);
  await data.manager.removeGroup({
    communityId: 'COM-AB12CD34',
    identity: { aliases: [ownerJid] },
    groupId: groupA,
  });
  const result = await data.manager.addGroup({
    communityId: 'COM-AB12CD34',
    identity: { aliases: [ownerJid] },
    groupId: groupB,
    parentCommunityId: parentB,
    parentCommunityName: 'Comunidade B',
  });

  assert.equal(result.ok, true);
  assert.equal(result.subscription.whatsappCommunityId, parentB);
});
