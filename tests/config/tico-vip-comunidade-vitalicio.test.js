'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  TICO_VIP_COMUNIDADE_LIFETIME_GRANTS,
  getLifetimeCommunityGrantForGroup,
  getLifetimeCommunityGrantsForOwner,
} = require('../../src/config/tico-vip-comunidade-vitalicio');
const benefits = require('../../src/services/tico-vip-comunidade/beneficios-vip');
const { listEarlyAccessRecipients } = require('../../src/services/tico-vip-comunidade/acesso-antecipado');

const groupId = '120363431760137347@g.us';
const secondGroupId = '120363413321662016@g.us';
const ownerJid = '5565993354137@s.whatsapp.net';

test('as concessões vitalícias são específicas para Resenha Obscura 2 e 3 e para o titular definido', () => {
  assert.equal(TICO_VIP_COMUNIDADE_LIFETIME_GRANTS.length, 2);
  assert.equal(getLifetimeCommunityGrantForGroup(groupId)?.groupName, 'Resenha Obscura 2');
  assert.equal(getLifetimeCommunityGrantForGroup(secondGroupId)?.groupName, 'Resenha Obscura 3');
  assert.equal(getLifetimeCommunityGrantForGroup('120363000000000001@g.us'), null);
  assert.equal(getLifetimeCommunityGrantsForOwner({ aliases: [ownerJid] }).length, 2);
  assert.equal(getLifetimeCommunityGrantsForOwner({ aliases: ['5511999999999@s.whatsapp.net'] }).length, 0);
});

test('reconhece a concessão no número principal sem assinatura, banco secundário ou número dedicado', async () => {
  const grant = await benefits.getActiveCommunitySubscriptionForGroup(groupId, {
    instanceRole: 'primary',
    env: {},
  });
  assert.equal(grant.lifetimeGrant, true);
  assert.equal(grant.status, 'active');
  assert.equal(grant.expiresAt, null);
  assert.equal(grant.dedicatedNumber, null);

  const unrelated = await benefits.getActiveCommunitySubscriptionForGroup(
    '120363000000000001@g.us',
    { instanceRole: 'primary', env: {} },
  );
  assert.equal(unrelated, null);
});

test('inclui o titular da concessão na lista de benefícios comunitários sem consultar o banco secundário', async () => {
  const activeByGroup = new Map();
  const added = await benefits.addCommunityGroupsForOwner(activeByGroup, {
    identityAliases: [ownerJid],
    env: {},
  });
  assert.equal(added, 2);
  assert.equal(activeByGroup.get(groupId).lifetimeGrant, true);
  assert.equal(activeByGroup.get(groupId).plan, 'community');
  assert.equal(activeByGroup.get(secondGroupId).lifetimeGrant, true);
  assert.equal(activeByGroup.get(secondGroupId).plan, 'community');
});

test('inclui o titular na lista de acesso antecipado sem depender de assinatura paga', async () => {
  const result = await listEarlyAccessRecipients({
    now: new Date('2026-12-18T12:00:00.000Z'),
  });
  const recipient = result.recipients.find(item => item.jid === ownerJid);
  assert.ok(recipient);
  assert.ok(recipient.sources.includes('community'));
  assert.ok(recipient.groupIds.includes(groupId));
});
