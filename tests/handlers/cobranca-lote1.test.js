
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const billing = require('../../src/handlers/cobranca');
const { PLANS, isAllowedBillingOrder } = require('../../src/config/tico-billing-plans');
const { calculatePackagePrice } = require('../../src/services/tico-billing/renovacao');
const { createPayment } = require('../../src/handlers/financeiro/cobranca/pagamento');

const ownerJid = '5511999999901@s.whatsapp.net';
const otherJid = '5511999999902@s.whatsapp.net';
const groupId = '120363090000000000@g.us';
const requestId = 'TK-A1B2C3D4';

function command(sock, models, senderJid, caption, jid = senderJid, isPrivate = true) {
  return billing.handleBillingMessage(sock, {}, {
    jid, senderJid, caption, isPrivate, prefixes: ['/'], models,
  });
}

test('catálogo comercial preserva preços, descontos, escopo e benefícios', () => {
  assert.equal(billing.PLANS, PLANS);
  assert.deepEqual(Object.keys(PLANS), ['basic', 'support', 'community', 'transfer']);
  assert.deepEqual(Object.values(PLANS).map(plan => plan.amountCents), [499, 699, 1190, 199]);
  assert.equal(PLANS.community.originalAmountCents, 1990);
  assert.equal(PLANS.community.maxGroups, 2);
  assert.equal(PLANS.transfer.monthly, false);
  assert.ok(Object.values(PLANS).every(Object.isFrozen));
  assert.equal(calculatePackagePrice(PLANS.support.amountCents, 2).discountPercent, 10);
  assert.equal(calculatePackagePrice(PLANS.community.amountCents, 6).discountPercent, 30);
  for (const plan of ['basic', 'support', 'community']) assert.ok(PLANS[plan].benefitDescriptions.length > 0);
  assert.equal(isAllowedBillingOrder('new', 'basic'), true);
  assert.equal(isAllowedBillingOrder('renewal', 'support'), true);
  assert.equal(isAllowedBillingOrder('community', 'community'), true);
  assert.equal(isAllowedBillingOrder('transfer', 'transfer'), true);
  assert.equal(isAllowedBillingOrder('new', 'transfer'), false);
  assert.equal(isAllowedBillingOrder('new', 'prata'), false);
  assert.equal(isAllowedBillingOrder('new', 'constructor'), false);
  assert.equal(billing.getConfiguredPixKey('constructor').key, null);
});

test('pedidos só aceitam serviços previstos e sempre usam preço calculado', async () => {
  const identity = billing.buildIdentity(ownerJid);
  let saved = null;
  const models = { Payment: { create: async values => { saved = values; } } };
  const sock = { sendMessage: async () => {} };
  await assert.rejects(createPayment(sock, {}, ownerJid, identity, models, {
    kind: 'new', plan: 'prata',
  }, '/'), /inv.lido/i);
  await assert.rejects(createPayment(sock, {}, ownerJid, identity, models, {
    kind: 'new', plan: 'transfer',
  }, '/'), /inv.lido/i);
  await assert.rejects(createPayment(sock, {}, ownerJid, identity, models, {
    kind: 'new', plan: 'basic', freeTransfer: true,
  }, '/'), /inv.lida/i);
  assert.equal(saved, null);
  await createPayment(sock, {}, ownerJid, identity, models, {
    kind: 'new', plan: 'basic', amountCents: 1, durationMonths: 2,
    discountPercent: 100, discountAmountCents: 997,
  }, '/');
  assert.equal(saved.amountCents, calculatePackagePrice(499, 2).amountCents);
  assert.equal(saved.baseAmountCents, 998);
  assert.equal(saved.discountPercent, 10);
  assert.equal(saved.status, 'awaiting_payment');
});

test('comando de contratação não aceita plano privado pago nem compra de moeda', async () => {
  const messages = [];
  const sock = { sendMessage: async (jid, payload) => messages.push(payload.text) };
  for (const input of ['prata', 'moedas', 'gold', 'privado']) {
    assert.equal(await command(sock, {}, ownerJid, '/pagamento ' + input), true);
  }
  assert.equal(messages.length, 4);
  for (const message of messages) {
    assert.match(message, /ESCOLHA UM SERVI.O/);
    assert.doesNotMatch(message, /SOLICITA..O DE PAGAMENTO/);
  }
});

function paymentFixture(kind = 'new') {
  const payment = {
    _id: 'payment-unit', requestId, ownerJid, ownerAliases: [ownerJid],
    ownerName: 'Cliente fictício', kind, plan: 'basic',
    amountCents: 499, status: 'awaiting_payment', durationMonths: 1,
    inviteCode: 'fake_invite_123', groupId,
  };
  const messages = [];
  let joined = 0;
  let updates = 0;
  const matches = query => {
    if (query.requestId && query.requestId !== payment.requestId) return false;
    if (query._id && query._id !== payment._id) return false;
    if (query.status && query.status !== payment.status) return false;
    if (query.$or && !query.$or.some(filter => {
      const [key, condition] = Object.entries(filter)[0];
      return (Array.isArray(payment[key]) ? payment[key] : [payment[key]])
        .some(value => condition.$in.includes(value));
    })) return false;
    return true;
  };
  const models = {
    Payment: {
      findOne: async query => matches(query) ? { ...payment } : null,
      find: async query => matches(query) ? [{ ...payment }] : [],
      findOneAndUpdate: async (query, mutation) => {
        if (!matches(query)) return null;
        Object.assign(payment, mutation.$set);
        return { ...payment };
      },
      updateOne: async (query, mutation) => {
        if (matches(query)) Object.assign(payment, mutation.$set);
      },
    },
    Subscription: {
      findOne: async () => null,
      findOneAndUpdate: async (_query, mutation) => {
        updates++;
        return { ...mutation.$set, groupId };
      },
    },
  };
  const sock = {
    sendMessage: async (jid, data) => messages.push({ jid, text: data.text }),
    groupGetInviteInfo: async () => ({ id: groupId, subject: 'Grupo fictício' }),
    groupFetchAllParticipating: async () => ({}),
    groupAcceptInvite: async () => { joined++; return groupId; },
  };
  return { payment, messages, models, sock, get joined() { return joined; }, get updates() { return updates; } };
}

test('paguei apenas encaminha pedido do titular e confirmação administrativa concorrente só ativa uma vez', async () => {
  const f = paymentFixture();
  const send = (jid, caption) => command(f.sock, f.models, jid, caption);
  await send(billing.ADMIN_JID, '/confirmarpagamento ' + requestId);
  assert.equal(f.payment.status, 'awaiting_payment');
  await send(otherJid, '/paguei ' + requestId);
  assert.equal(f.payment.status, 'awaiting_payment');
  await send(ownerJid, '/paguei prata');
  assert.equal(f.payment.status, 'awaiting_payment');
  await send(ownerJid, '/paguei ' + requestId);
  assert.equal(f.payment.status, 'pending_review');
  assert.equal(f.joined, 0);
  assert.equal(f.updates, 0);
  await send(otherJid, '/statuspagamento ' + requestId);
  assert.doesNotMatch(f.messages.at(-1).text, new RegExp(requestId));
  await send(ownerJid, '/confirmarpagamento ' + requestId);
  assert.equal(f.payment.status, 'pending_review');
  await Promise.all([
    send(billing.ADMIN_JID, '/confirmarpagamento ' + requestId),
    send(billing.ADMIN_JID, '/confirmarpagamento ' + requestId),
  ]);
  assert.equal(f.payment.status, 'approved');
  assert.equal(f.joined, 1);
  assert.equal(f.updates, 1);
  await send(billing.ADMIN_JID, '/confirmarpagamento ' + requestId);
  assert.equal(f.joined, 1);
  assert.equal(f.updates, 1);
});

test('aprovação de renovação não altera assinatura que mudou de titular', async () => {
  const f = paymentFixture('renewal');
  f.payment.status = 'pending_review';
  let query;
  f.models.Subscription.findOne = async filter => {
    query = filter;
    // A assinatura de outro titular não satisfaz o filtro do pedido original.
    return filter.$or?.some(item => item.ownerJid?.$in.includes(otherJid))
      ? { ownerJid: otherJid } : null;
  };
  await command(f.sock, f.models, billing.ADMIN_JID, '/confirmarpagamento ' + requestId);
  assert.equal(query.groupId, groupId);
  assert.deepEqual(query.$or[0].ownerJid.$in, [ownerJid]);
  // O Pix foi conferido, mas a ativação não pode alterar assinatura alheia.
  assert.equal(f.payment.status, 'approved');
  assert.equal(f.payment.fulfillmentStatus, 'processing');
  assert.equal(f.payment.fulfillmentBlocked, true);
  assert.ok(f.payment.reviewedAt instanceof Date);
  assert.equal(f.payment.reviewedBy, billing.ADMIN_JID);
  const reviewedAt = f.payment.reviewedAt;
  await command(f.sock, f.models, billing.ADMIN_JID, '/confirmarpagamento ' + requestId);
  assert.equal(f.payment.reviewedAt, reviewedAt);
  assert.equal(f.updates, 0);
  assert.equal(f.joined, 0);
});

test('nova aprovação não toma grupo vinculado a outro titular, mesmo vencido', async () => {
  const f = paymentFixture();
  f.payment.status = 'pending_review';
  f.models.Subscription.findOne = async () => ({ groupId, status: 'expired',
    ownerJid: otherJid, ownerAliases: [otherJid], expiresAt: new Date(0) });
  await command(f.sock, f.models, billing.ADMIN_JID, '/confirmarpagamento ' + requestId);
  // O Pix foi conferido, mas a ativação não pode alterar assinatura alheia.
  assert.equal(f.payment.status, 'approved');
  assert.equal(f.payment.fulfillmentStatus, 'processing');
  assert.equal(f.payment.fulfillmentBlocked, true);
  assert.ok(f.payment.reviewedAt instanceof Date);
  assert.equal(f.payment.reviewedBy, billing.ADMIN_JID);
  const reviewedAt = f.payment.reviewedAt;
  await command(f.sock, f.models, billing.ADMIN_JID, '/confirmarpagamento ' + requestId);
  assert.equal(f.payment.reviewedAt, reviewedAt);
  assert.equal(f.updates, 0);
  assert.equal(f.joined, 0);
});

test('transferência semanal gratuita não emite Pix nem solicita aprovação manual quando execução indisponível', async () => {
  const identity = billing.buildIdentity(ownerJid);
  const sent = [];
  let saved;
  let claim;
  const models = { Payment: {
    create: async values => { saved = values; },
    findOneAndUpdate: async (filter, mutation) => {
      claim = { filter, mutation };
      // Simula falha antes de adquirir o processamento: não se inventa aprovação.
      throw new Error('indisponível');
    },
  } };
  const sock = { sendMessage: async (jid, payload) => sent.push({ jid, text: payload.text }) };
  await createPayment(sock, {}, ownerJid, identity, models, {
    kind: 'transfer', plan: 'transfer', freeTransfer: true, freeTransferCommunityId: 'COM-A1B2C3D4',
    amountCents: 0, groupId, inviteLink: 'https://chat.whatsapp.com/fake_invite_123',
  }, '/');
  assert.equal(saved.amountCents, 0);
  assert.equal(saved.status, 'pending_review');
  assert.equal(saved.freeTransfer, true);
  assert.equal(saved.automaticFreeTransfer, true);
  assert.equal(claim.filter.requestId, saved.requestId);
  assert.equal(claim.filter.status, 'pending_review');
  assert.equal(claim.filter.kind, 'transfer');
  assert.equal(claim.filter.freeTransfer, true);
  assert.equal(claim.filter.amountCents, 0);
  assert.deepEqual(claim.filter.$or[0].ownerJid.$in, [ownerJid]);
  assert.equal(claim.mutation.$set.status, 'processing');
  assert.equal(claim.mutation.$set.reviewedBy, 'automatic_free_transfer');
  assert.equal(sent.length, 2);
  assert.equal(sent.some(entry => entry.text.includes(billing.PIX_RANDOM_KEY)), false);
  assert.ok(sent.some(entry => /N.o fa.a PIX/i.test(entry.text)));
  assert.ok(sent.some(entry => /TRANSFER.NCIA PENDENTE/i.test(entry.text)));
  assert.equal(sent.some(entry => /AGUARDANDO APROVA/i.test(entry.text)), false);
});
