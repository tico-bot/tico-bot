'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { listEarlyAccessRecipients } = require('../../../src/services/tico-vip-comunidade/acesso-antecipado');

const now = new Date('2026-12-18T12:00:00.000Z');
const activeExpiry = new Date('2027-01-18T12:00:00.000Z');
const expiredExpiry = new Date('2026-12-17T12:00:00.000Z');
const ownerJid = '5511999999999@s.whatsapp.net';
const communityOwner = '5511888888888@s.whatsapp.net';

test('reúne titulares VIP tradicionais e comunitários ativos sem exigir número dedicado', async () => {
  const result = await listEarlyAccessRecipients({
    now,
    lifetimeGrants: [],
    subscriptionModel: {
      find: async query => {
        assert.equal(query.plan, 'support');
        assert.equal(query.status, 'active');
        return [{
          ownerJid,
          ownerName: 'Cliente VIP',
          plan: 'support',
          status: 'active',
          expiresAt: activeExpiry,
          groupId: '120363000000000001@g.us',
        }];
      },
    },
    communityRuntime: {
      listAllCommunitySubscriptions: async () => [{
        ownerJid: communityOwner,
        ownerName: 'Cliente Comunidade',
        status: 'active',
        expiresAt: activeExpiry,
        dedicatedNumber: null,
        communityId: 'COM-AB12CD34',
        groups: [{ groupId: '120363000000000002@g.us' }],
      }],
    },
  });

  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.recipients.map(item => item.jid).sort(), [communityOwner, ownerJid].sort());
  assert.equal(result.recipients.find(item => item.jid === communityOwner).communityIds[0], 'COM-AB12CD34');
  assert.equal(result.recipients.find(item => item.jid === ownerJid).groupIds[0], '120363000000000001@g.us');
});

test('filtra planos básicos, assinaturas vencidas e identidades inválidas', async () => {
  const result = await listEarlyAccessRecipients({
    now,
    lifetimeGrants: [],
    subscriptionModel: {
      find: async () => [
        { ownerJid, plan: 'basic', status: 'active', expiresAt: activeExpiry },
        { ownerJid: '5511777777777@s.whatsapp.net', plan: 'support', status: 'expired', expiresAt: activeExpiry },
        { ownerJid: 'not-a-jid', plan: 'support', status: 'active', expiresAt: activeExpiry },
        { ownerJid: '5511666666666@s.whatsapp.net', plan: 'support', status: 'active', expiresAt: expiredExpiry },
      ],
    },
    communityRuntime: {
      listAllCommunitySubscriptions: async () => [{
        ownerJid: '5511555555555@s.whatsapp.net',
        status: 'suspended',
        expiresAt: activeExpiry,
        communityId: 'COM-AB12CD34',
      }],
    },
  });

  assert.deepEqual(result.recipients, []);
});

test('deduplica titulares com várias assinaturas e agrega comunidades/grupos', async () => {
  const result = await listEarlyAccessRecipients({
    now,
    lifetimeGrants: [],
    subscriptionModel: {
      find: async () => [{
        ownerJid,
        ownerAliases: ['123456789@lid'],
        ownerName: 'Cliente',
        plan: 'support',
        status: 'active',
        expiresAt: activeExpiry,
        groupId: '120363000000000001@g.us',
      }],
    },
    communityRuntime: {
      listAllCommunitySubscriptions: async () => [
        {
          ownerJid: '123456789@lid',
          ownerAliases: [ownerJid],
          ownerName: 'Cliente Comunidade',
          status: 'active',
          expiresAt: activeExpiry,
          communityId: 'COM-AB12CD34',
          groups: [{ groupId: '120363000000000002@g.us' }],
        },
        {
          ownerJid: '123456789@lid',
          ownerAliases: [ownerJid],
          status: 'active',
          expiresAt: activeExpiry,
          communityId: 'COM-CD34EF56',
          groups: [{ groupId: '120363000000000003@g.us' }],
        },
      ],
    },
  });

  assert.equal(result.recipients.length, 1);
  assert.deepEqual(result.recipients[0].sources.sort(), ['community', 'traditional']);
  assert.deepEqual(result.recipients[0].communityIds.sort(), ['COM-AB12CD34', 'COM-CD34EF56']);
  assert.equal(result.recipients[0].groupIds.length, 3);
});

test('relata falhas de fontes sem impedir o uso da outra fonte', async () => {
  const result = await listEarlyAccessRecipients({
    now,
    lifetimeGrants: [],
    subscriptionModel: { find: async () => { throw new Error('billing unavailable'); } },
    communityRuntime: {
      listAllCommunitySubscriptions: async () => [{
        ownerJid: communityOwner,
        status: 'active',
        expiresAt: activeExpiry,
      }],
    },
  });

  assert.equal(result.recipients.length, 1);
  assert.equal(result.recipients[0].jid, communityOwner);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].source, 'traditional');
});
