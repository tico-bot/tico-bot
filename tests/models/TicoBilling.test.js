'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { Payment } = require('../../src/models/billing/TicoBilling');

test('o modelo de cobrança aceita pedidos do Tico VIP Comunidade sem alterar os planos tradicionais', async () => {
  const payment = new Payment({
    requestId: 'TK-AB12CD34',
    ownerJid: '5511999999999@s.whatsapp.net',
    ownerAliases: ['5511999999999@s.whatsapp.net'],
    kind: 'community',
    plan: 'community',
    amountCents: 1190,
    originalAmountCents: 1990,
    durationMonths: 1,
    campaign: 'christmas',
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    status: 'awaiting_payment',
  });

  await payment.validate();
  assert.equal(payment.plan, 'community');
  assert.equal(payment.amountCents, 1190);
  assert.equal(payment.originalAmountCents, 1990);
  assert.equal(payment.durationMonths, 1);
  assert.equal(payment.communityId, 'COM-AB12CD34');
  assert.equal(payment.instanceId, 'community-ab12cd34');
});

test('aceita uma transferência gratuita com valor zero e rejeita valor zero sem benefício', async () => {
  const free = new Payment({
    requestId: 'TK-FREE1234', ownerJid: '5511999999999@s.whatsapp.net',
    kind: 'transfer', plan: 'transfer', amountCents: 0, freeTransfer: true,
    freeTransferCommunityId: 'COM-AB12CD34', status: 'pending_review',
  });
  await free.validate();
  assert.equal(free.amountCents, 0);

  const invalid = new Payment({
    requestId: 'TK-INVALID', ownerJid: '5511999999999@s.whatsapp.net',
    kind: 'transfer', plan: 'transfer', amountCents: 0,
  });
  const error = await invalid.validate().then(() => null, caught => caught);
  assert.ok(error?.errors?.amountCents);
});

test('o enum de planos mantém Básico, Tico VIP e transferência e adiciona Comunidade', () => {
  const allowed = Payment.schema.path('plan').enumValues;
  assert.deepEqual(allowed, ['basic', 'support', 'transfer', 'community']);
  const kinds = Payment.schema.path('kind').enumValues;
  assert.deepEqual(kinds, ['new', 'renewal', 'transfer', 'community']);
});
