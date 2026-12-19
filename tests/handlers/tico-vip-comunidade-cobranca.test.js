'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const billing = require('../../src/handlers/cobranca');
test('reconhece o Tico VIP Comunidade como plano de cobrança próprio', () => {
  assert.equal(billing.planFromInput('comunidade'), 'community');
  assert.equal(billing.planFromInput('Tico VIP Comunidade'), 'community');
  assert.equal(billing.PLANS.community.amountCents, 1190);
  assert.equal(billing.PLANS.community.originalAmountCents, 1990);
  assert.equal(billing.PLANS.community.durationMonths, 1);
  assert.equal(billing.getConfiguredPixKey('community').key, billing.PIX_RANDOM_KEY);
});

test('/planos apresenta o Tico VIP Comunidade com preço, promoção e limites aprovados', async () => {
  const sent = [];
  const ownerJid = '5511999999999@s.whatsapp.net';
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: '/planos',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['/'],
    models: {},
  });

  assert.equal(handled, true);
  assert.match(sent[0][1].text, /TICO VIP COMUNIDADE/);
  assert.match(sent[0][1].text, /PROMOÇÃO ESPECIAL DE NATAL/);
  assert.match(sent[0][1].text, /VALOR: \*R\$\s*11,90\* \(de R\$\s*19,90\)/);
  assert.doesNotMatch(sent[0][1].text, /DURAÇÃO: 1 mês/);
  assert.match(sent[0][1].text, /transferência de grupo gratuita a cada 7 dias/);
  assert.match(sent[0][1].text, /Inclui todos os benefícios do Tico VIP tradicional/);
  assert.match(sent[0][1].text, /até 2 grupos da mesma Comunidade do WhatsApp/);
  assert.match(sent[0][1].text, /Número de WhatsApp dedicado, com nome e foto personalizados/);
  assert.match(sent[0][1].text, /Mensagens automáticas programadas para os dias e horários escolhidos/);
  assert.match(sent[0][1].text, /gerenciamento completo/);
  assert.match(sent[0][1].text, /Consulte todos os benefícios e limites: \*\/menuvip\*/);
  assert.match(sent[0][1].text, /pagamento comunidade/);
  assert.doesNotMatch(sent[0][1].text, /(?:\/|!|#)msg(?:add|lista|ver|edit|pausa|retoma|cancel)/);
  assert.doesNotMatch(sent[0][1].text, /PLANO RECOMENDADO|downloads prioritários|Backup diário|acesso antecipado/iu);
});

test('/pagamento comunidade cria pedido PIX com preço e duração congelados', async () => {
  const sent = [];
  let created = null;
  let lookupCalls = 0;
  const ownerJid = '5511999999999@s.whatsapp.net';
  const models = {
    Payment: {
      findOne: async () => { lookupCalls += 1; return null; },
      create: async values => { created = values; return values; },
    },
  };
  const runtime = {
    getCommunitySubscription: async () => null,
    activateCommunitySubscription: async () => { throw new Error('Não deve ativar durante a criação da cobrança'); },
    listCommunitySubscriptionsForOwner: async () => [],
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: '/pagamento comunidade',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
    communityRuntime: runtime,
  });

  assert.equal(handled, true);
  assert.equal(lookupCalls, 1);
  assert.equal(created.kind, 'community');
  assert.equal(created.plan, 'community');
  assert.match(created.requestId, /^TK-[A-F0-9]{8}$/);
  assert.match(created.communityId, /^COM-[A-F0-9]{8}$/);
  assert.match(created.instanceId, /^community-[a-f0-9]{8}$/);
  assert.equal(created.amountCents, 1190);
  assert.equal(created.originalAmountCents, 1990);
  assert.equal(created.durationMonths, 1);
  assert.equal(created.campaign, 'christmas');
  assert.equal(created.status, 'awaiting_payment');
  assert.equal(created.groupId, null);
  assert.equal(created.inviteCode, null);
  assert.equal(sent.length, 3);
  assert.match(sent[0][1].text, /R\$\s*19,90/);
  assert.match(sent[0][1].text, /R\$\s*11,90/);
  assert.match(sent[0][1].text, /ID da comunidade/);
  assert.equal(sent[1][1].text, created.requestId);
  assert.equal(sent[2][1].text, billing.PIX_RANDOM_KEY);
});

test('/pagamento comunidade 2m aplica desconto por período sobre a mensalidade promocional', async () => {
  const sent = [];
  let created = null;
  const ownerJid = '5511999999999@s.whatsapp.net';
  const models = {
    Payment: {
      findOne: async () => null,
      create: async values => { created = values; return values; },
    },
  };
  const runtime = {
    getCommunitySubscription: async () => null,
    activateCommunitySubscription: async () => null,
    listCommunitySubscriptionsForOwner: async () => [],
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: '!pagamento comunidade 2m',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
    models,
    communityRuntime: runtime,
  });

  assert.equal(created.durationMonths, 2);
  assert.equal(created.baseAmountCents, 2380);
  assert.equal(created.discountPercent, 10);
  assert.equal(created.discountAmountCents, 240);
  assert.equal(created.amountCents, 2140);
  assert.equal(created.originalAmountCents, 3980);
  assert.match(sent[0][1].text, /Você ganhou 10% de desconto/);
  assert.match(sent[0][1].text, /R\$\s*21,40/);
  assert.match(sent[0][1].text, /R\$\s*39,80/);
  assert.match(sent[0][1].text, /promoção mensal/);
});

test('impede gerar um segundo PIX comunitário enquanto já existe cobrança em aberto', async () => {
  let created = 0;
  const sent = [];
  const ownerJid = '5511999999999@s.whatsapp.net';
  const models = {
    Payment: {
      findOne: async () => ({
        requestId: 'TK-AB12CD34',
        status: 'pending_review',
        fulfillmentStatus: 'not_required',
      }),
      create: async () => { created += 1; },
    },
  };
  const runtime = {
    getCommunitySubscription: async () => null,
    activateCommunitySubscription: async () => null,
    listCommunitySubscriptionsForOwner: async () => [],
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: '!pagamento comunidade',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
    models,
    communityRuntime: runtime,
  });

  assert.equal(created, 0);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /COBRANÇA COMUNITÁRIA EM ABERTO/);
  assert.match(sent[0][1].text, /TK-AB12CD34/);
});

test('renovação exige que o ID comunitário pertença ao responsável e preserva a instância', async () => {
  const sent = [];
  let created = null;
  const ownerJid = '5511999999999@s.whatsapp.net';
  const models = {
    Subscription: { find: async () => [] },
    Payment: {
      findOne: async () => null,
      create: async values => { created = values; return values; },
    },
  };
  const community = {
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    ownerJid,
    ownerAliases: [ownerJid],
    status: 'expired',
  };
  const runtime = {
    getCommunitySubscription: async () => community,
    activateCommunitySubscription: async () => null,
    listCommunitySubscriptionsForOwner: async () => [community],
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: '!renovar COM-AB12CD34',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
    models,
    communityRuntime: runtime,
  });

  assert.equal(created.communityId, 'COM-AB12CD34');
  assert.equal(created.instanceId, 'community-ab12cd34');
  assert.equal(created.kind, 'community');
  assert.equal(created.amountCents, 1190);
  assert.equal(sent.length, 3);
  assert.match(sent[0][1].text, /COM-AB12CD34/);
  assert.equal(sent[1][1].text, created.requestId);
  assert.equal(sent[2][1].text, billing.PIX_RANDOM_KEY);
});

test('não permite renovar uma comunidade de outro responsável', async () => {
  let created = 0;
  const sent = [];
  const ownerJid = '5511999999999@s.whatsapp.net';
  const runtime = {
    getCommunitySubscription: async () => ({
      communityId: 'COM-AB12CD34',
      instanceId: 'community-ab12cd34',
      ownerJid: '5511888888888@s.whatsapp.net',
      ownerAliases: ['5511888888888@s.whatsapp.net'],
      status: 'active',
    }),
    activateCommunitySubscription: async () => null,
    listCommunitySubscriptionsForOwner: async () => [],
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: '!renovar COM-AB12CD34',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
    models: {
      Subscription: { find: async () => [] },
      Payment: { findOne: async () => null, create: async () => { created += 1; } },
    },
    communityRuntime: runtime,
  });

  assert.equal(created, 0);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /ASSINATURA NÃO ENCONTRADA/);
});

test('aprovação administrativa cria assinatura comunitária e provisiona processo dedicado', async () => {
  const adminJid = '5565993354137@s.whatsapp.net';
  const ownerJid = '5511999999999@s.whatsapp.net';
  const payment = {
    _id: 'community-payment-1',
    requestId: 'TK-AB12CD34',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente Comunidade',
    kind: 'community',
    plan: 'community',
    amountCents: 1190,
    originalAmountCents: 1990,
    durationMonths: 1,
    campaign: 'christmas',
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    status: 'processing',
  };
  let approvedUpdate = null;
  let activationInput = null;
  const sent = [];
  const subscription = {
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    status: 'active',
    amountCents: 1190,
    originalAmountCents: 1990,
    expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    groups: [],
  };
  const runtime = {
    activateCommunitySubscription: async values => {
      activationInput = values;
      return {
        subscription,
        provisioning: { started: true, instanceId: subscription.instanceId },
        idempotent: false,
      };
    },
    getCommunitySubscription: async () => subscription,
    listCommunitySubscriptionsForOwner: async () => [subscription],
  };
  const models = {
    Payment: {
      findOneAndUpdate: async () => ({ ...payment, status: 'processing' }),
      updateOne: async (filter, update) => { approvedUpdate = { filter, update }; },
    },
    Subscription: {},
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: adminJid,
    caption: '/confirmarpagamento TK-AB12CD34',
    senderJid: adminJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
    communityRuntime: runtime,
  });

  assert.equal(handled, true);
  assert.equal(activationInput.communityId, 'COM-AB12CD34');
  assert.equal(activationInput.instanceId, 'community-ab12cd34');
  assert.equal(activationInput.paymentRequestId, 'TK-AB12CD34');
  assert.equal(activationInput.amountCents, 1190);
  assert.equal(activationInput.originalAmountCents, 1990);
  assert.equal(approvedUpdate.update.$set.status, 'approved');
  assert.equal(approvedUpdate.update.$set.fulfillmentStatus, 'completed');
  assert.equal(sent.some(call => call[0] === ownerJid && /TICO VIP COMUNIDADE ATIVADO/.test(call[1].text)), true);
  assert.equal(sent.some(call => call[0] === adminJid && /PAGAMENTO COMUNITÁRIO APROVADO/.test(call[1].text)), true);
});

test('minhamensalidade inclui assinatura comunitária e instrução de renovação pelo ID', async () => {
  const sent = [];
  const ownerJid = '5511999999999@s.whatsapp.net';
  const community = {
    communityId: 'COM-AB12CD34',
    instanceId: 'community-ab12cd34',
    ownerJid,
    status: 'active',
    amountCents: 1190,
    expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    groups: [{ groupId: '120363000000001@g.us' }],
  };
  const runtime = {
    activateCommunitySubscription: async () => null,
    getCommunitySubscription: async () => community,
    listCommunitySubscriptionsForOwner: async () => [community],
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: '!minhamensalidade',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
    models: { Subscription: { find: async () => [] } },
    communityRuntime: runtime,
  });

  assert.match(sent[0][1].text, /Tico VIP Comunidade/);
  assert.match(sent[0][1].text, /COM-AB12CD34/);
  assert.match(sent[0][1].text, /1\/2/);
  assert.match(sent[0][1].text, /!renovar COM-AB12CD34/);
});


test('aprovação registra a assinatura, mas mantém provisionamento em andamento enquanto falta o número', async () => {
  const adminJid = '5565993354137@s.whatsapp.net';
  const ownerJid = '5511999999999@s.whatsapp.net';
  const payment = {
    _id: 'community-payment-waiting',
    requestId: 'TK-CD34EF56',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente Comunidade',
    kind: 'community',
    plan: 'community',
    amountCents: 1190,
    originalAmountCents: 1990,
    durationMonths: 1,
    campaign: 'christmas',
    communityId: 'COM-CD34EF56',
    instanceId: 'community-cd34ef56',
    status: 'processing',
  };
  let approvedUpdate = null;
  const sent = [];
  const subscription = {
    communityId: 'COM-CD34EF56',
    instanceId: 'community-cd34ef56',
    status: 'active',
    amountCents: 1190,
    expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    dedicatedNumber: null,
    groups: [],
  };
  const runtime = {
    activateCommunitySubscription: async () => ({
      subscription,
      provisioning: {
        started: false,
        reason: 'DEDICATED_NUMBER_NOT_CONFIGURED',
        instanceId: subscription.instanceId,
      },
      idempotent: false,
    }),
    getCommunitySubscription: async () => subscription,
    listCommunitySubscriptionsForOwner: async () => [subscription],
  };
  const models = {
    Payment: {
      findOneAndUpdate: async () => ({ ...payment, status: 'processing' }),
      updateOne: async (filter, update) => { approvedUpdate = { filter, update }; },
    },
    Subscription: {},
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  await billing.handleBillingMessage(sock, {}, {
    jid: adminJid,
    caption: '/confirmarpagamento TK-CD34EF56',
    senderJid: adminJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
    communityRuntime: runtime,
  });

  assert.equal(approvedUpdate.update.$set.status, 'approved');
  assert.equal(approvedUpdate.update.$set.fulfillmentStatus, 'processing');
  assert.equal(sent.some(call =>
    call[0] === ownerJid && /aguarda a aquisição\/configuração do número dedicado/u.test(call[1].text)
  ), true);
  assert.equal(sent.some(call =>
    call[0] === adminJid && /Aguardando compra\/cadastro do número dedicado/u.test(call[1].text)
  ), true);
});
