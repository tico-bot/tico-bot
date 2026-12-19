'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vip = require('../../src/handlers/tico-vip');

const groupId = '120363000000000000@g.us';
test('processos secundários não herdam grupos VIP permanentes do número principal', async () => {
  const oldRole = process.env.TICO_INSTANCE_ROLE;
  const oldUri = process.env.TICO_SECONDARY_MONGO_URI;
  process.env.TICO_INSTANCE_ROLE = 'secondary';
  delete process.env.TICO_SECONDARY_MONGO_URI;

  try {
    const permanentGroup = '120363431499204883@g.us';
    const Subscription = { findOne: async () => null };
    assert.equal(await vip.isVipGroupActive(permanentGroup, { Subscription }), false);

    let backupWrites = 0;
    const backupResult = await vip.processVipBackupMaintenance({}, {
      billing: { Subscription: { find: async () => [] } },
      vip: {
        Backup: {
          find: async () => [],
          create: async () => { backupWrites += 1; },
          deleteMany: async () => {},
        },
      },
      GrupoConfig: {
        findOne: () => ({ select: () => ({ lean: async () => ({}) }) }),
      },
    });
    assert.deepEqual(backupResult, { scanned: 0, created: 0 });
    assert.equal(backupWrites, 0);

    let ticketWrites = 0;
    const ownerJid = '5565993354137@s.whatsapp.net';
    const sent = [];
    const handled = await vip.handlePrivateSupport(
      { sendMessage: async (...args) => sent.push(args) },
      {},
      ownerJid,
      { ownerJid, aliases: [ownerJid], phone: '5565993354137' },
      'Preciso de suporte para um grupo.',
      '!',
      {
        billing: { Subscription: { find: async () => [] } },
        vip: { Ticket: { create: async () => { ticketWrites += 1; } } },
      },
    );
    assert.equal(handled, true);
    assert.equal(ticketWrites, 0);
    assert.match(sent[0][1].text, /RECURSO EXCLUSIVO DO TICO VIP/);
  } finally {
    if (oldRole === undefined) delete process.env.TICO_INSTANCE_ROLE;
    else process.env.TICO_INSTANCE_ROLE = oldRole;
    if (oldUri === undefined) delete process.env.TICO_SECONDARY_MONGO_URI;
    else process.env.TICO_SECONDARY_MONGO_URI = oldUri;
  }
});


test('suporte VIP comunitário funciona no número principal enquanto falta comprar o número dedicado', async () => {
  const ownerJid = '5511888888888@s.whatsapp.net';
  const communityGroup = '120363000000000001@g.us';
  const sent = [];
  let saved = null;
  const models = {
    billing: { Subscription: { find: async () => [] } },
    vip: {
      Ticket: {
        findOne: async () => null,
        create: async values => { saved = values; return values; },
      },
    },
    communityRuntime: {
      listCommunitySubscriptionsForOwner: async ({ aliases }) => {
        assert.deepEqual(aliases, [ownerJid]);
        return [{
          communityId: 'COM-AB12CD34',
          status: 'active',
          expiresAt: new Date(Date.now() + 86400000),
          dedicatedNumber: null,
          groups: [{ groupId: communityGroup, groupName: 'Grupo Comunidade' }],
        }];
      },
    },
  };
  const identity = { ownerJid, aliases: [ownerJid], phone: '5511888888888' };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await vip.handlePrivateSupport(
    sock, { pushName: 'Cliente Comunidade' }, ownerJid, identity,
    'Preciso de ajuda para configurar o grupo comunitário.', '!', models
  );

  assert.equal(handled, true);
  assert.deepEqual(saved.groupIds, [communityGroup]);
  assert.match(sent[0][1].text, /NOVO CHAMADO - PRIORIDADE VIP|NOVO CHAMADO — PRIORIDADE VIP/u);
  assert.match(sent[1][1].text, /CHAMADO VIP REGISTRADO/u);
});


test('fila VIP do YouTube reconhece grupos comunitários somente no processo secundário', async () => {
  const now = new Date('2026-12-18T20:00:00.000Z');
  const calls = [];
  const Subscription = { findOne: async () => null };
  const communityRuntime = {
    getActiveCommunitySubscriptionForGroup: async (...args) => {
      calls.push(args);
      return {
        communityId: 'COM-AB12CD34',
        instanceId: 'community-ab12cd34',
        status: 'active',
        expiresAt: new Date('2027-01-18T20:00:00.000Z'),
        dedicatedNumber: '+5511999999999',
      };
    },
  };

  const active = await vip.isVipGroupActive(groupId, {
    now,
    Subscription,
    instanceRole: 'secondary',
    instanceId: 'community-ab12cd34',
    secondaryMongoUri: 'mongodb://secondary/tico_vip_comunidade',
    communityRuntime,
    skipCache: true,
  });
  assert.equal(active, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], groupId);
  assert.equal(calls[0][1], now);

  const primary = await vip.isVipGroupActive(groupId, {
    now,
    Subscription,
    instanceRole: 'primary',
    secondaryMongoUri: 'mongodb://secondary/tico_vip_comunidade',
    communityRuntime,
    skipCache: true,
  });
  assert.equal(primary, false);
  assert.equal(calls.length, 1);
});

test('fila VIP não reconhece comunidade enquanto o número dedicado não está cadastrado', async () => {
  const now = new Date('2026-12-18T20:00:00.000Z');
  const Subscription = { findOne: async () => null };
  const communityRuntime = {
    getActiveCommunitySubscriptionForGroup: async () => ({
      communityId: 'COM-AB12CD34',
      instanceId: 'community-ab12cd34',
      status: 'active',
      expiresAt: new Date('2027-01-18T20:00:00.000Z'),
      dedicatedNumber: null,
    }),
  };

  const active = await vip.isVipGroupActive(groupId, {
    now,
    Subscription,
    instanceRole: 'secondary',
    instanceId: 'community-ab12cd34',
    secondaryMongoUri: 'mongodb://secondary/tico_vip_comunidade',
    communityRuntime,
    skipCache: true,
  });
  assert.equal(active, false);
});


test('backup automático no secundário inclui grupos da comunidade, sem herdar grupos permanentes do principal', async () => {
  const oldRole = process.env.TICO_INSTANCE_ROLE;
  const oldUri = process.env.TICO_SECONDARY_MONGO_URI;
  const oldInstanceId = process.env.TICO_INSTANCE_ID;
  process.env.TICO_INSTANCE_ROLE = 'secondary';
  process.env.TICO_INSTANCE_ID = 'community-ab12cd34';
  process.env.TICO_SECONDARY_MONGO_URI = 'mongodb://secondary/tico_vip_comunidade';

  try {
    const communityGroup = '120363000000000001@g.us';
    const permanentGroup = '120363431499204883@g.us';
    const now = new Date('2026-12-18T20:00:00.000Z');
    const backups = [];
    const result = await vip.processVipBackupMaintenance({}, {
      billing: { Subscription: { find: async () => [] } },
      communityRuntime: {
        listActiveCommunitySubscriptions: async () => [
          {
            communityId: 'COM-AB12CD34',
            instanceId: 'community-ab12cd34',
            status: 'active',
            expiresAt: new Date('2027-01-18T20:00:00.000Z'),
            dedicatedNumber: '+5511999999999',
            groups: [{ groupId: communityGroup, groupName: 'Grupo Comunitário' }],
          },
          {
            communityId: 'COM-OTHER001',
            instanceId: 'community-other001',
            status: 'active',
            expiresAt: new Date('2027-01-18T20:00:00.000Z'),
            dedicatedNumber: '+5511888888888',
            groups: [{ groupId: '120363000000000002@g.us', groupName: 'Grupo de Outra Instância' }],
          },
        ],
      },
      vip: {
        Backup: {
          find: async () => [],
          create: async values => {
            backups.push({ ...values, createdAt: now });
            return values;
          },
          deleteMany: async () => {},
        },
      },
      GrupoConfig: {
        findOne: () => ({ select: () => ({ lean: async () => ({ antiLink: true }) }) }),
      },
    }, now);

    assert.deepEqual(result, { scanned: 1, created: 1 });
    assert.deepEqual(backups.map(item => item.groupId), [communityGroup]);
    assert.equal(backups.some(item => item.groupId === permanentGroup), false);
  } finally {
    if (oldRole === undefined) delete process.env.TICO_INSTANCE_ROLE;
    else process.env.TICO_INSTANCE_ROLE = oldRole;
    if (oldUri === undefined) delete process.env.TICO_SECONDARY_MONGO_URI;
    else process.env.TICO_SECONDARY_MONGO_URI = oldUri;
    if (oldInstanceId === undefined) delete process.env.TICO_INSTANCE_ID;
    else process.env.TICO_INSTANCE_ID = oldInstanceId;
  }
});
