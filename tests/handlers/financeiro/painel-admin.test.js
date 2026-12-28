'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const models = require('../../../src/models/billing/TicoBilling');
const painel = require('../../../src/handlers/financeiro/painel-admin');
const { TICO_VIP_INCLUDED_GROUPS } = require('../../../src/config/tico-vip-groups');
const cobranca = require('../../../src/handlers/financeiro/cobranca');

const originals = {
  paymentCount: models.Payment.countDocuments,
  paymentFind: models.Payment.find,
  subscriptionCount: models.Subscription.countDocuments,
  subscriptionFind: models.Subscription.find,
};

const payments = [
  {
    requestId: 'TK-A1B2C3D4',
    ownerName: 'Cliente Um',
    ownerPhone: '5565999999999',
    plan: 'support',
    amountCents: 699,
    kind: 'new',
    status: 'pending_review',
    fulfillmentStatus: 'not_required',
    groupId: null,
    groupName: null,
    inviteCode: 'InviteCode123',
    createdAt: new Date('2026-12-15T12:00:00Z'),
    paymentReportedAt: new Date('2026-12-15T12:30:00Z'),
  },
  {
    requestId: 'TK-E5F6A7B8',
    ownerName: 'Cliente Dois',
    plan: 'basic',
    amountCents: 499,
    kind: 'renewal',
    status: 'approved',
    fulfillmentStatus: 'completed',
    groupId: '120363000000000001@g.us',
    groupName: 'Grupo Dois',
    createdAt: new Date('2026-12-14T12:00:00Z'),
  },
];
const subscriptions = [{
  groupId: '120363000000000001@g.us',
  groupName: 'Grupo Dois',
  ownerName: 'Cliente Dois',
  ownerPhone: '5565888888888',
  plan: 'basic',
  amountCents: 499,
  status: 'active',
  startedAt: new Date('2026-12-01T00:00:00Z'),
  expiresAt: new Date('2027-01-01T00:00:00Z'),
}];

function queryChain(rows, trace = {}) {
  return {
    select(value) { trace.select = value; return this; },
    sort(value) { trace.sort = value; return this; },
    skip(value) { trace.skip = value; return this; },
    limit(value) { trace.limit = value; return this; },
    lean: async () => rows,
  };
}

test.before(() => {
  models.Payment.countDocuments = async filter => {
    if (filter.status === 'pending_review') return 2;
    if (filter.status === 'awaiting_payment') return 3;
    return 2;
  };
  models.Payment.find = filter => queryChain(
    filter?.status === 'approved' ? [{ amountCents: 499 }, { amountCents: 699 }] : payments
  );

  models.Subscription.countDocuments = async filter => {
    if (filter.expiresAt?.$gt && filter.expiresAt?.$lte) return 1;
    if (filter.$or) return 2;
    if (filter.plan === 'support') return 2;
    if (filter.plan === 'basic') return 3;
    return 5;
  };
  models.Subscription.find = () => queryChain(subscriptions);
});

test.after(() => {
  models.Payment.countDocuments = originals.paymentCount;
  models.Payment.find = originals.paymentFind;
  models.Subscription.countDocuments = originals.subscriptionCount;
  models.Subscription.find = originals.subscriptionFind;
});

test('o resumo agrega fila, planos activos, vencimentos e recebimentos mensais', async () => {
  const result = await painel.getOverview(new Date('2026-12-16T12:00:00Z'));
  assert.equal(result.pendingPayments, 2);
  assert.equal(result.awaitingPayments, 3);
  assert.equal(result.activeSubscriptions, 5 + TICO_VIP_INCLUDED_GROUPS.length);
  assert.equal(result.activeVipSubscriptions, 2 + TICO_VIP_INCLUDED_GROUPS.length);
  assert.equal(result.activeBasicSubscriptions, 3);
  assert.equal(result.expiringSoon, 1);
  assert.equal(result.expiredSubscriptions, 2);
  assert.equal(result.monthlyRevenueCents, 1198);
  assert.equal(result.includedVipGroups.length, TICO_VIP_INCLUDED_GROUPS.length);
});

test('a listagem de pagamentos aplica paginação e converte os registos em dados públicos', async () => {
  let trace = null;
  models.Payment.find = filter => {
    trace = {};
    return queryChain(payments, trace);
  };
  const result = await painel.listPayments({
    status: 'pending_review', kind: 'new', search: 'Cliente', page: 2, limit: 10,
  });
  assert.equal(result.total, 2);
  assert.equal(result.page, 2);
  assert.equal(result.limit, 10);
  assert.equal(trace.skip, 10);
  assert.equal(trace.limit, 10);
  assert.equal(result.items[0].requestId, 'TK-A1B2C3D4');
  assert.equal(result.items[0].hasInvite, true);
  assert.equal(result.items[0].amountCents, 699);
});

test('a listagem separa assinaturas pagas dos grupos VIP permanentes', async () => {
  const result = await painel.listSubscriptions({ status: 'all', plan: 'all', page: 1, limit: 20 });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].active, true);
  assert.equal(result.items[0].permanent, false);
  assert.equal(result.includedGroups.length, TICO_VIP_INCLUDED_GROUPS.length);
  assert.equal(result.communityItems.length, 0);
  assert.ok(result.includedGroups.every(group => group.permanent && group.amountCents === 0));
});

test('a recusa pelo painel reutiliza o fluxo canónico de cobrança e notifica o cliente', async () => {
  const originalFindOne = models.Payment.findOne;
  const originalFindOneAndUpdate = models.Payment.findOneAndUpdate;
  let status = 'pending_review';
  const payment = {
    requestId: 'TK-A1B2C3D4',
    ownerJid: '5565999999999@s.whatsapp.net',
    ownerName: 'Cliente Um',
    ownerPhone: '5565999999999',
    plan: 'support',
    amountCents: 699,
    kind: 'new',
    fulfillmentStatus: 'not_required',
    groupId: null,
  };
  const sent = [];
  const sock = {
    sendMessage: async (...args) => {
      sent.push(args);
      return { ok: true };
    },
  };

  models.Payment.findOne = () => ({
    lean: async () => ({ ...payment, status }),
  });
  models.Payment.findOneAndUpdate = async (_filter, update) => {
    status = update.$set.status;
    return { ...payment, status };
  };

  try {
    const result = await cobranca.handlePanelAdminAction(sock, 'reject', 'TK-A1B2C3D4');
    assert.equal(result.status, 'rejected');
    assert.equal(status, 'rejected');
    assert.equal(sent.length, 2);
    assert.equal(sent[0][0], payment.ownerJid);
  } finally {
    models.Payment.findOne = originalFindOne;
    models.Payment.findOneAndUpdate = originalFindOneAndUpdate;
  }
});


test('o painel financeiro reconhece metadados de cobranças comunitárias', () => {
  const dto = painel.paymentDto({
    requestId: 'TK-AB12CD34',
    ownerName: 'Cliente Comunidade',
    plan: 'community',
    amountCents: 1190,
    originalAmountCents: 1990,
    durationMonths: 1,
    campaign: 'christmas',
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    kind: 'community',
    status: 'approved',
  });

  assert.equal(dto.plan, 'community');
  assert.equal(dto.amountCents, 1190);
  assert.equal(dto.originalAmountCents, 1990);
  assert.equal(dto.durationMonths, 1);
  assert.equal(dto.campaign, 'christmas');
  assert.equal(dto.communityId, 'COM-AB12CD34');
  assert.equal(dto.instanceId, 'community-ab12cd34');
});

test('o painel converte assinatura comunitária com os dois grupos e identidade de instância', () => {
  const dto = painel.communitySubscriptionDto({
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    ownerName: 'Cliente Comunidade',
    ownerPhone: '5511999999999',
    status: 'active',
    amountCents: 1190,
    originalAmountCents: 1990,
    durationMonths: 1,
    campaign: 'christmas',
    groups: [
      { groupId: '120363000000000001@g.us', groupName: 'Grupo A' },
      { groupId: '120363000000000002@g.us', groupName: 'Grupo B' },
    ],
    expiresAt: new Date('2027-01-18T20:00:00.000Z'),
  }, new Date('2026-12-18T20:00:00.000Z'));

  assert.equal(dto.plan, 'community');
  assert.equal(dto.active, true);
  assert.equal(dto.communityId, 'COM-AB12CD34');
  assert.equal(dto.groups.length, 2);
  assert.equal(dto.dedicatedNumberConfigured, false);
  assert.equal(dto.dedicatedIdentityAuthenticated, false);
  assert.equal(dto.provisioningStatus, 'waiting_dedicated_number');
  assert.equal(dto.botNameConfigured, false);
  assert.equal(dto.botPhotoConfigured, false);
  assert.equal(dto.amountCents, 1190);
  assert.equal(dto.originalAmountCents, 1990);
});

test('a listagem de pagamentos aplica o filtro do novo plano', async () => {
  let filter = null;
  models.Payment.find = value => {
    filter = value;
    return queryChain([]);
  };
  models.Payment.countDocuments = async value => {
    filter = value;
    return 0;
  };

  const result = await painel.listPayments({ plan: 'community' });
  assert.deepEqual(filter, { plan: 'community' });
  assert.equal(result.total, 0);
});


test('o resumo financeiro aceita a fonte comunitária sem consultar o banco por conta própria', async () => {
  const now = new Date('2026-12-18T20:00:00.000Z');
  const communityRuntime = {
    listAllCommunitySubscriptions: async () => [
      {
        communityId: 'COM-ACTIVE01',
        instanceId: 'community-active01',
        status: 'active',
        expiresAt: new Date('2026-12-20T20:00:00.000Z'),
      },
      {
        communityId: 'COM-EXPIRED1',
        instanceId: 'community-expired1',
        status: 'expired',
        expiresAt: new Date('2026-12-17T20:00:00.000Z'),
      },
    ],
  };
  const result = await painel.getOverview(now, communityRuntime);
  assert.equal(result.activeCommunitySubscriptions, 1);
  assert.equal(result.expiringCommunitySoon, 1);
  assert.equal(result.expiredCommunitySubscriptions, 1);
  assert.equal(result.communityAwaitingDedicatedNumber, 1);
  assert.equal(result.communityAwaitingAuthentication, 0);
});

test('a listagem administrativa mantém assinaturas comunitárias em uma secção própria', async () => {
  const communityRuntime = {
    listAllCommunitySubscriptions: async () => [{
      communityId: 'COM-ACTIVE01',
      instanceId: 'community-active01',
      ownerName: 'Cliente Comunidade',
      status: 'active',
      amountCents: 1190,
      originalAmountCents: 1990,
      durationMonths: 1,
      groups: [{ groupId: '120363000000000001@g.us', groupName: 'Grupo A' }],
      expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    }],
  };
  const result = await painel.listSubscriptions(
    { status: 'active', plan: 'community' },
    new Date('2026-12-18T20:00:00.000Z'),
    communityRuntime,
  );

  assert.equal(result.items.length, 1, 'o resultado legado mantém a paginação própria');
  assert.equal(result.communityItems.length, 1);
  assert.equal(result.communityTotal, 1);
  assert.equal(result.communityItems[0].communityId, 'COM-ACTIVE01');
  assert.equal(result.communityItems[0].groups.length, 1);
});



test('o painel identifica separadamente espera de autenticação e identidade comunitária validada', () => {
  const now = new Date('2026-12-18T20:00:00.000Z');
  const waiting = painel.communitySubscriptionDto({
    communityId: 'COM-READY001',
    instanceId: 'community-ready001',
    status: 'active',
    dedicatedNumber: '+5511999999999',
    dedicatedJid: null,
    botIdentity: { displayName: 'Tico VIP', profileImageConfigured: true },
    expiresAt: new Date('2027-01-18T20:00:00.000Z'),
  }, now);
  assert.equal(waiting.dedicatedNumberConfigured, true);
  assert.equal(waiting.dedicatedIdentityAuthenticated, false);
  assert.equal(waiting.provisioningStatus, 'waiting_authentication');
  assert.equal(waiting.botNameConfigured, true);
  assert.equal(waiting.botPhotoConfigured, true);

  const verified = painel.communitySubscriptionDto({
    communityId: 'COM-READY002',
    instanceId: 'community-ready002',
    status: 'active',
    dedicatedNumber: '+5511999999999',
    dedicatedJid: '5511999999999@s.whatsapp.net',
    expiresAt: new Date('2027-01-18T20:00:00.000Z'),
  }, now);
  assert.equal(verified.provisioningStatus, 'authenticated');
});
