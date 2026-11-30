'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const billing = require('./cobranca');

function tlv(tag, value) {
  return tag + String(value.length).padStart(2, '0') + value;
}

function pixPayload(amount) {
  return tlv('00', '01') + tlv('01', '11') + tlv('54', amount);
}

test('identifica somente links do host oficial de convite de grupos WhatsApp', () => {
  assert.equal(billing.extractGroupInviteCode('Convite: https://chat.whatsapp.com/AbCdEf_123456'), 'AbCdEf_123456');
  assert.equal(billing.extractGroupInviteCode('chat.whatsapp.com/AbCdEf_123456'), 'AbCdEf_123456');
  assert.equal(billing.extractGroupInviteCode('https://chat.whatsapp.com.evil.example/AbCdEf_123456'), null);
  assert.equal(billing.extractGroupInviteCode('https://example.com/chat.whatsapp.com/AbCdEf_123456'), null);
});

test('valida o valor embutido no PIX e recusa o código antigo de R$ 5,00', () => {
  const basic = pixPayload('4.99');
  const support = pixPayload('6.99');
  const transfer = pixPayload('1.99');
  const oldFiveReais = pixPayload('5.00');

  assert.equal(billing.extractPixAmount(basic), 499);
  assert.equal(billing.isPixPayloadForAmount(basic, 499), true);
  assert.equal(billing.isPixPayloadForAmount(support, 699), true);
  assert.equal(billing.isPixPayloadForAmount(transfer, 199), true);
  assert.equal(billing.isPixPayloadForAmount(oldFiveReais, 499), false);
  assert.deepEqual(billing.getConfiguredPixCode('basic', { TICO_PIX_BASIC: oldFiveReais }), {
    code: null,
    reason: 'PIX_VALOR_INCORRETO',
  });
});

test('só autoriza o número administrativo confirmado e apenas no privado', () => {
  const admin = '5565993354137@s.whatsapp.net';
  assert.equal(billing.isAuthorizedAdminSender({
    isPrivate: true,
    senderJid: admin,
  }), true);

  assert.equal(billing.isAuthorizedAdminSender({
    isPrivate: true,
    senderJid: '12345678901@lid',
    alternateJids: [admin],
  }), true);

  assert.equal(billing.isAuthorizedAdminSender({
    isPrivate: false,
    senderJid: admin,
  }), false);

  assert.equal(billing.isAuthorizedAdminSender({
    isPrivate: true,
    senderJid: '5565993354138@s.whatsapp.net',
  }), false);
});

test('normaliza os nomes de planos, valores e comandos com prefixo', () => {
  assert.equal(billing.planFromInput('básico'), 'basic');
  assert.equal(billing.planFromInput('SUPORTE'), 'support');
  assert.equal(billing.planFromInput('transferência'), 'transfer');
  assert.equal(billing.formatMoney(499), 'R$ 4,99');
  assert.deepEqual(billing.parseCommand('/pagamento basico', ['/']), {
    prefix: '/',
    name: 'pagamento',
    args: ['basico'],
    rawArgs: 'basico',
  });
});

test('adiciona um mês-calendário sem avançar indevidamente o dia', () => {
  const result = billing.addOneCalendarMonth(new Date(2026, 0, 31, 12, 0, 0));
  assert.equal(result.getFullYear(), 2026);
  assert.equal(result.getMonth(), 1);
  assert.equal(result.getDate(), 28);
  assert.equal(result.getHours(), 12);
});

test('convite recebido no privado cria uma intenção e informa planos e condições', async () => {
  let saved = null;
  const sent = [];
  const models = {
    InviteIntent: {
      findOneAndUpdate: async (filter, update, options) => {
        saved = { filter, update, options };
        return { _id: 'invite-1' };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => ({ subject: 'Grupo de Teste' }),
  };
  const msg = { pushName: 'Cliente', key: { remoteJid: '5511999999999@s.whatsapp.net' } };

  const handled = await billing.handleBillingMessage(sock, msg, {
    jid: '5511999999999@s.whatsapp.net',
    caption: 'https://chat.whatsapp.com/AbCdEf_123456',
    senderJid: '5511999999999@s.whatsapp.net',
    alternateJids: [],
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(saved.update.$set.inviteCode, 'AbCdEf_123456');
  assert.equal(saved.update.$set.inviteLink, 'https://chat.whatsapp.com/AbCdEf_123456');
  assert.match(sent[0][1].text, /R\$ 4,99 por mês/);
  assert.match(sent[0][1].text, /R\$ 6,99 por mês/);
  assert.match(sent[0][1].text, /conferência manual/);
  assert.match(sent[0][1].text, /transferência de grupo.*R\$ 1,99/is);
});

test('/planos apresenta os valores e instruções com a identidade visual do Tico', async () => {
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await billing.handleBillingMessage(sock, { key: {} }, {
    jid: '5511999999999@s.whatsapp.net',
    caption: '/planos',
    senderJid: '5511999999999@s.whatsapp.net',
    isPrivate: true,
    prefixes: ['/'],
    models: {},
  });

  assert.equal(handled, true);
  assert.equal(sent.length, 1);
  const message = sent[0][1].text;
  assert.match(message, /^╔══════════════════════╗/);
  assert.match(message, /🔥 Tico 🔥/);
  assert.match(message, /PLANOS E VALORES/);
  assert.match(message, /MAIS DE 500 COMANDOS/);
  assert.match(message, /Jogos, figurinhas, downloads, relacionamentos, ferramentas para grupos/i);
  assert.match(message, /R\$ 4,99 por mês/);
  assert.match(message, /R\$ 6,99 por mês/);
  assert.match(message, /R\$ 1,99 por transferência/);
  assert.match(message, /cobrança única, não mensal/i);
  assert.match(message, /paguei CODIGO/);
  assert.match(message, /antes de pagar ou depois que o pagamento for confirmado/i);
  assert.match(message, /NÃO HÁ ESTORNO OU DEVOLUÇÃO/i);
  assert.match(message, /não fazemos estornos nem devoluções de valores/i);
});

test('comandos administrativos não executam em grupos nem para outros números', async () => {
  let reads = 0;
  const models = {
    Payment: { find: async () => { reads += 1; return []; } },
    Subscription: { find: async () => { reads += 1; return []; } },
  };
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const msg = { key: {} };

  const groupHandled = await billing.handleBillingMessage(sock, msg, {
    jid: '120363000000000000@g.us',
    caption: '/pagamentos',
    senderJid: '5565993354137@s.whatsapp.net',
    isPrivate: false,
    prefixes: ['/'],
    models,
  });
  const otherHandled = await billing.handleBillingMessage(sock, msg, {
    jid: '5511888888888@s.whatsapp.net',
    caption: '/mensalidades',
    senderJid: '5511888888888@s.whatsapp.net',
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(groupHandled, true);
  assert.equal(otherHandled, true);
  assert.equal(reads, 0);
  assert.equal(sent.length, 2);
  assert.match(sent[0][1].text, /só funcionam no privado/i);
  assert.match(sent[1][1].text, /só pode ser utilizado pelo responsável/i);
});

test('comandos administrativos funcionam no privado do número autorizado', async () => {
  const sent = [];
  const models = {
    Subscription: { find: async () => [] },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await billing.handleBillingMessage(sock, {
    key: { remoteJid: '5565993354137@s.whatsapp.net' },
  }, {
    jid: '5565993354137@s.whatsapp.net',
    caption: '/mensalidades',
    senderJid: '5565993354137@s.whatsapp.net',
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.match(sent[0][1].text, /não existem mensalidades/i);
});

test('/pagamentos reconhece o telefone administrativo no JID privado mesmo quando o remetente chega como LID', async () => {
  const sent = [];
  let queryCount = 0;
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const models = {
    Payment: {
      find: async (filter) => {
        queryCount += 1;
        assert.deepEqual(filter, { status: 'pending_review' });
        return [];
      },
    },
  };
  const adminPhoneJid = '5565993354137@s.whatsapp.net';
  const handled = await billing.handleBillingMessage(sock, {
    key: { remoteJid: adminPhoneJid },
  }, {
    jid: adminPhoneJid,
    caption: '/pagamentos',
    senderJid: '10485760000123@lid',
    alternateJids: [],
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(queryCount, 1, 'a fila de pagamentos deve ser consultada');
  assert.match(sent[0][1].text, /não há pagamentos aguardando conferência/i);
});

test('não consome convite quando o PIX do valor correto ainda não foi configurado', async () => {
  const original = process.env.TICO_PIX_BASIC;
  delete process.env.TICO_PIX_BASIC;
  let consumed = 0;
  let created = 0;
  const sent = [];
  const models = {
    InviteIntent: {
      findOne: async () => ({ _id: 'invite-2', inviteCode: 'AbCdEf_123456', inviteLink: 'https://chat.whatsapp.com/AbCdEf_123456' }),
      updateOne: async () => { consumed += 1; },
    },
    Payment: { create: async () => { created += 1; } },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  try {
    const handled = await billing.handleBillingMessage(sock, {}, {
      jid: '5511999999999@s.whatsapp.net',
      caption: '/pagamento basico',
      senderJid: '5511999999999@s.whatsapp.net',
      isPrivate: true,
      prefixes: ['/'],
      models,
    });
    assert.equal(handled, true);
    assert.equal(created, 0);
    assert.equal(consumed, 0);
    assert.match(sent[0][1].text, /PIX.*ainda não foi configurado/i);
  } finally {
    if (original === undefined) delete process.env.TICO_PIX_BASIC;
    else process.env.TICO_PIX_BASIC = original;
  }
});

test('vencimento marca a mensalidade como expirada e retira o bot do grupo', async () => {
  const expired = {
    _id: 'subscription-1',
    groupId: '120363000000000000@g.us',
    ownerJid: '5511999999999@s.whatsapp.net',
    groupName: 'Grupo de teste',
    expiresAt: new Date('2026-11-01T12:00:00.000Z'),
  };
  const updates = [];
  const left = [];
  const sent = [];
  const models = {
    Subscription: {
      find: async () => [expired],
      findOneAndUpdate: async (filter, update) => {
        updates.push({ filter, update });
        return { ...expired, status: 'expired' };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupLeave: async groupId => left.push(groupId),
  };

  await billing.processBillingMaintenance(sock, models, new Date('2026-11-29T12:00:00.000Z'));

  assert.equal(updates.length, 1);
  assert.equal(updates[0].update.$set.status, 'expired');
  assert.deepEqual(left, [expired.groupId]);
  assert.equal(sent.length, 2);
});


test('cria solicitação com valor exato e código de referência após configurar PIX válido', async () => {
  const original = process.env.TICO_PIX_BASIC;
  process.env.TICO_PIX_BASIC = pixPayload('4.99');
  let created = null;
  let consumed = 0;
  const sent = [];
  const models = {
    InviteIntent: {
      findOne: async () => ({ _id: 'invite-3', inviteCode: 'AbCdEf_123456', inviteLink: 'https://chat.whatsapp.com/AbCdEf_123456' }),
      updateOne: async () => { consumed += 1; },
    },
    Payment: {
      create: async values => {
        created = values;
        return values;
      },
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  try {
    const handled = await billing.handleBillingMessage(sock, {}, {
      jid: '5511999999999@s.whatsapp.net',
      caption: '/pagamento basico',
      senderJid: '5511999999999@s.whatsapp.net',
      isPrivate: true,
      prefixes: ['/'],
      models,
    });

    assert.equal(handled, true);
    assert.equal(created.plan, 'basic');
    assert.equal(created.kind, 'new');
    assert.equal(created.amountCents, 499);
    assert.equal(created.status, 'awaiting_payment');
    assert.match(created.requestId, /^TK-[A-F0-9]{8}$/);
    assert.equal(consumed, 1);
    assert.equal(sent.length, 2);
    assert.match(sent[0][1].text, /R\$\s*4,99/);
    assert.ok(sent[0][1].text.includes(pixPayload('4.99')), 'a mensagem principal deve manter o PIX completo');
    assert.match(sent[0][1].text, new RegExp(created.requestId));
    assert.match(sent[0][1].text, /paguei/);
    assert.ok(sent[0][1].text.includes('/cancelarpagamento ' + created.requestId));
    assert.equal(sent[1][1].text, pixPayload('4.99'), 'a segunda mensagem deve conter somente o PIX');
  } finally {
    if (original === undefined) delete process.env.TICO_PIX_BASIC;
    else process.env.TICO_PIX_BASIC = original;
  }
});

test('plano com suporte também envia o PIX isolado sem removê-lo da mensagem principal', async () => {
  const original = process.env.TICO_PIX_SUPPORT;
  const payload = pixPayload('6.99');
  process.env.TICO_PIX_SUPPORT = payload;
  const sent = [];
  const models = {
    InviteIntent: { findOne: async () => null },
    Subscription: { find: async () => [] },
    Payment: { create: async values => values },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const identity = '5511999999999@s.whatsapp.net';

  try {
    const handled = await billing.handleBillingMessage(sock, {}, {
      jid: identity,
      caption: '/pagamento suporte',
      senderJid: identity,
      isPrivate: true,
      prefixes: ['/'],
      models,
    });

    assert.equal(handled, true);
    assert.equal(sent.length, 2);
    assert.ok(sent[0][1].text.includes(payload), 'a mensagem principal deve manter o PIX completo');
    assert.ok(sent[0][1].text.includes('/cancelarpagamento ' + sent[0][1].text.match(/TK-[A-F0-9]{8}/)?.[0]));
    assert.equal(sent[1][1].text, payload, 'a segunda mensagem deve conter somente o PIX');
  } finally {
    if (original === undefined) delete process.env.TICO_PIX_SUPPORT;
    else process.env.TICO_PIX_SUPPORT = original;
  }
});

test('/cancelarpagamento cancela somente a solicitação do próprio usuário que aguarda pagamento', async () => {
  const identity = '5511999999999@s.whatsapp.net';
  let update = null;
  const sent = [];
  const models = {
    Payment: {
      findOneAndUpdate: async (filter, change, options) => {
        update = { filter, change, options };
        return { requestId: 'TK-AB12CD34', status: 'cancelled' };
      },
      findOne: async () => null,
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: identity,
    caption: '/cancelarpagamento TK-AB12CD34',
    senderJid: identity,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(update.filter.requestId, 'TK-AB12CD34');
  assert.equal(update.filter.status, 'awaiting_payment');
  assert.ok(update.filter.$or.some(item => item.ownerJid.$in.includes(identity)));
  assert.equal(update.change.$set.status, 'cancelled');
  assert.ok(update.change.$set.cancelledAt instanceof Date);
  assert.match(sent[0][1].text, /PEDIDO CANCELADO/);
});

test('/cancelarpagamento não cancela pedido já enviado para conferência', async () => {
  const identity = '5511999999999@s.whatsapp.net';
  const sent = [];
  let updates = 0;
  const models = {
    Payment: {
      findOneAndUpdate: async () => { updates += 1; return null; },
      findOne: async () => ({ requestId: 'TK-AB12CD34', status: 'pending_review', fulfillmentStatus: 'not_required' }),
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: identity,
    caption: '/cancelarpagamento TK-AB12CD34',
    senderJid: identity,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(updates, 1);
  assert.match(sent[0][1].text, /NÃO FOI POSSÍVEL CANCELAR/);
  assert.match(sent[0][1].text, /Aguardando conferência manual/);
});

test('mensalidade vencida exige novo convite antes de emitir pagamento para reativação', async () => {
  let paymentsCreated = 0;
  const sent = [];
  const models = {
    InviteIntent: { findOne: async () => null },
    Subscription: {
      find: async () => [{
        groupId: '120363000000000000@g.us',
        status: 'expired',
        expiresAt: new Date('2026-10-01T12:00:00.000Z'),
      }],
    },
    Payment: { create: async () => { paymentsCreated += 1; } },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: '5511999999999@s.whatsapp.net',
    caption: '/pagamento basico',
    senderJid: '5511999999999@s.whatsapp.net',
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(paymentsCreated, 0);
  assert.match(sent[0][1].text, /já venceu/);
  assert.match(sent[0][1].text, /link de convite/i);
});


test('convite para grupo já ativo do próprio responsável gera renovação, não nova admissão', async () => {
  const original = process.env.TICO_PIX_BASIC;
  process.env.TICO_PIX_BASIC = pixPayload('4.99');
  let paymentCreated = null;
  let intentConsumed = 0;
  let subscriptionQuery = null;
  const sent = [];
  const identity = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000000@g.us';
  const models = {
    InviteIntent: {
      findOne: async () => ({
        _id: 'invite-active',
        groupId,
        inviteCode: 'AbCdEf_123456',
        inviteLink: 'https://chat.whatsapp.com/AbCdEf_123456',
      }),
      updateOne: async () => { intentConsumed += 1; },
    },
    Subscription: {
      findOne: async query => {
        subscriptionQuery = query;
        return {
          groupId,
          ownerJid: identity,
          status: 'active',
          expiresAt: new Date(Date.now() + 86400000),
        };
      },
    },
    Payment: {
      create: async value => { paymentCreated = value; },
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  try {
    await billing.handleBillingMessage(sock, {}, {
      jid: identity,
      caption: '/pagamento basico',
      senderJid: identity,
      isPrivate: true,
      prefixes: ['/'],
      models,
    });

    assert.equal(subscriptionQuery.groupId, groupId);
    assert.equal(subscriptionQuery.$or[0].ownerJid.$in.includes(identity), true);
    assert.equal(paymentCreated.kind, 'renewal');
    assert.equal(paymentCreated.groupId, groupId);
    assert.equal(paymentCreated.inviteCode, null);
    assert.equal(intentConsumed, 1);
    assert.match(sent[0][1].text, /4,99/);
  } finally {
    if (original === undefined) delete process.env.TICO_PIX_BASIC;
    else process.env.TICO_PIX_BASIC = original;
  }
});

test('confirmação administrativa aprova o PIX e registra a assinatura do grupo após aceitar o convite', async () => {
  const adminJid = '5565993354137@s.whatsapp.net';
  const ownerJid = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000000@g.us';
  const payment = {
    _id: 'payment-1',
    requestId: 'TK-AB12CD34',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    kind: 'new',
    plan: 'basic',
    amountCents: 499,
    status: 'processing',
    inviteCode: 'AbCdEf_123456',
    inviteLink: 'https://chat.whatsapp.com/AbCdEf_123456',
  };
  let paymentStatusUpdate = null;
  let subscriptionUpdate = null;
  const sent = [];
  const models = {
    Payment: {
      findOneAndUpdate: async () => ({ ...payment, status: 'processing' }),
      updateOne: async (filter, update) => { paymentStatusUpdate = { filter, update }; },
    },
    Subscription: {
      findOne: async () => null,
      findOneAndUpdate: async (filter, update) => {
        subscriptionUpdate = { filter, update };
        return { groupId, ...update.$set };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => ({ id: groupId, subject: 'Grupo Pago' }),
    groupFetchAllParticipating: async () => ({}),
    groupAcceptInvite: async () => groupId,
  };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: adminJid,
    caption: '/confirmarpagamento TK-AB12CD34',
    senderJid: adminJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(subscriptionUpdate.filter.groupId, groupId);
  assert.equal(subscriptionUpdate.update.$set.ownerJid, ownerJid);
  assert.equal(subscriptionUpdate.update.$set.plan, 'basic');
  assert.equal(subscriptionUpdate.update.$set.amountCents, 499);
  assert.ok(subscriptionUpdate.update.$set.expiresAt instanceof Date);
  assert.equal(paymentStatusUpdate.update.$set.status, 'approved');
  assert.equal(sent.some(call => call[0] === ownerJid && /PAGAMENTO CONFIRMADO/.test(call[1].text)), true);
  assert.equal(sent.some(call => call[0] === adminJid && /aprovado/.test(call[1].text)), true);
});


test('mantém o Tico no grupo enquanto uma renovação aguarda conferência manual', async () => {
  const expiredSoon = {
    _id: 'subscription-pending',
    groupId: '120363000000000001@g.us',
    ownerJid: '5511999999999@s.whatsapp.net',
    expiresAt: new Date('2026-11-28T12:00:00.000Z'),
  };
  let expirationUpdates = 0;
  let pendingQuery = null;
  const left = [];
  const sent = [];
  const models = {
    Subscription: {
      find: async () => [expiredSoon],
      findOneAndUpdate: async () => { expirationUpdates += 1; return expiredSoon; },
    },
    Payment: {
      findOne: async query => {
        pendingQuery = query;
        return { requestId: 'TK-PENDING01', status: 'pending_review' };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupLeave: async groupId => left.push(groupId),
  };

  await billing.processBillingMaintenance(sock, models, new Date('2026-11-29T12:00:00.000Z'));

  assert.equal(pendingQuery.groupId, expiredSoon.groupId);
  assert.equal(pendingQuery.kind, 'renewal');
  assert.deepEqual(pendingQuery.status.$in, ['pending_review', 'processing']);
  assert.equal(expirationUpdates, 0);
  assert.deepEqual(left, []);
  assert.deepEqual(sent, []);
});


test('permite solicitar plano básico sem enviar o link do grupo antes do pagamento', async () => {
  const original = process.env.TICO_PIX_BASIC;
  process.env.TICO_PIX_BASIC = pixPayload('4.99');
  let created = null;
  const sent = [];
  const identity = '5511999999999@s.whatsapp.net';
  const models = {
    InviteIntent: { findOne: async () => null },
    Subscription: { find: async () => [] },
    Payment: { create: async values => { created = values; return values; } },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  try {
    const handled = await billing.handleBillingMessage(sock, {}, {
      jid: identity,
      caption: '/pagamento basico',
      senderJid: identity,
      isPrivate: true,
      prefixes: ['/'],
      models,
    });

    assert.equal(handled, true);
    assert.equal(created.kind, 'new');
    assert.equal(created.plan, 'basic');
    assert.equal(created.inviteCode, null);
    assert.equal(created.inviteLink, null);
    assert.match(sent[0][1].text, /depois que o pagamento for confirmado/i);
  } finally {
    if (original === undefined) delete process.env.TICO_PIX_BASIC;
    else process.env.TICO_PIX_BASIC = original;
  }
});

test('ao confirmar pagamento sem convite, informa o cliente e aguarda o link sem tentar entrar em grupo', async () => {
  const adminJid = '5565993354137@s.whatsapp.net';
  const ownerJid = '5511999999999@s.whatsapp.net';
  const payment = {
    _id: 'payment-no-invite',
    requestId: 'TK-NOLINK01',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    kind: 'new',
    plan: 'basic',
    amountCents: 499,
    status: 'processing',
    inviteCode: null,
    inviteLink: null,
  };
  let confirmationUpdate = null;
  const sent = [];
  const models = {
    Payment: {
      findOneAndUpdate: async () => ({ ...payment, status: 'processing' }),
      updateOne: async (filter, update) => { confirmationUpdate = { filter, update }; },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupAcceptInvite: async () => { throw new Error('Não deveria tentar entrar sem convite'); },
  };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: adminJid,
    caption: '/confirmarpagamento TK-NOLINK01',
    senderJid: adminJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(confirmationUpdate.update.$set.status, 'approved');
  assert.equal(confirmationUpdate.update.$set.fulfillmentStatus, 'awaiting_invite');
  assert.equal(sent.some(call => call[0] === ownerJid && /PAGAMENTO CONFIRMADO/.test(call[1].text)), true);
  assert.equal(sent.some(call => call[0] === ownerJid && /envie agora.*link de convite/i.test(call[1].text)), true);
  assert.equal(sent.some(call => call[0] === adminJid && /precisa enviar o link do grupo/i.test(call[1].text)), true);
});

test('adiciona automaticamente o Tico quando o cliente envia o link após a confirmação do pagamento', async () => {
  const ownerJid = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000009@g.us';
  const payment = {
    _id: 'payment-awaiting-link',
    requestId: 'TK-LINK1234',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    kind: 'new',
    plan: 'support',
    amountCents: 699,
    status: 'approved',
    fulfillmentStatus: 'awaiting_invite',
  };
  const paymentUpdates = [];
  const invitationUpdates = [];
  const subscriptionCreated = [];
  const sent = [];
  const models = {
    InviteIntent: {
      findOneAndUpdate: async () => ({ _id: 'invite-after-payment' }),
      updateOne: async (...args) => invitationUpdates.push(args),
    },
    Payment: {
      findOne: async query => {
        if (query.status?.$in) return null;
        assert.equal(query.status, 'approved');
        assert.equal(query.fulfillmentStatus, 'awaiting_invite');
        assert.equal(query.$or[0].ownerJid.$in.includes(ownerJid), true);
        return payment;
      },
      findOneAndUpdate: async (filter, update) => {
        paymentUpdates.push({ filter, update });
        return { ...payment, ...update.$set };
      },
      updateOne: async (...args) => paymentUpdates.push(args),
    },
    Subscription: {
      findOne: async () => null,
      create: async values => {
        subscriptionCreated.push(values);
        return values;
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => ({ id: groupId, subject: 'Grupo Depois do Pagamento' }),
    groupFetchAllParticipating: async () => ({}),
    groupAcceptInvite: async code => {
      assert.equal(code, 'AbCdEf_123456');
      return groupId;
    },
  };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: 'https://chat.whatsapp.com/AbCdEf_123456',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(subscriptionCreated.length, 1);
  assert.equal(subscriptionCreated[0].groupId, groupId);
  assert.equal(subscriptionCreated[0].ownerJid, ownerJid);
  assert.equal(subscriptionCreated[0].plan, 'support');
  assert.equal(subscriptionCreated[0].amountCents, 699);
  assert.equal(paymentUpdates.some(item => item.update?.$set?.fulfillmentStatus === 'processing'), true);
  assert.equal(paymentUpdates.some(item => item.update?.$set?.fulfillmentStatus === 'completed'), true);
  assert.equal(paymentUpdates.some(item => item.update?.$set?.groupId === groupId), true);
  assert.equal(invitationUpdates.length, 1);
  assert.equal(sock.groupAcceptInvite instanceof Function, true);
  assert.equal(sent.some(call => call[0] === ownerJid && /PAGAMENTO CONFIRMADO E TICO ADICIONADO/.test(call[1].text)), true);
});


test('guarda o link enviado após solicitar o PIX para usá-lo quando o pagamento for aprovado', async () => {
  const ownerJid = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000010@g.us';
  let attachedUpdate = null;
  let consumed = 0;
  const sent = [];
  const models = {
    InviteIntent: {
      findOneAndUpdate: async () => ({ _id: 'invite-awaiting-payment' }),
      updateOne: async () => { consumed += 1; },
    },
    Payment: {
      findOne: async query => {
        assert.equal(query.status.$in.includes('awaiting_payment'), true);
        assert.equal(query.inviteCode, null);
        return {
          _id: 'payment-awaiting-payment',
          requestId: 'TK-BEFORE01',
          kind: 'new',
        };
      },
      findOneAndUpdate: async (filter, update) => {
        attachedUpdate = { filter, update };
        return { requestId: 'TK-BEFORE01', ...update.$set };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => ({ id: groupId, subject: 'Grupo informado antes da aprovação' }),
  };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: 'https://chat.whatsapp.com/AbCdEf_123456',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['/'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(attachedUpdate.update.$set.inviteCode, 'AbCdEf_123456');
  assert.equal(attachedUpdate.update.$set.inviteLink, 'https://chat.whatsapp.com/AbCdEf_123456');
  assert.equal(attachedUpdate.update.$set.groupId, groupId);
  assert.equal(consumed, 1);
  assert.match(sent[0][1].text, /Link do grupo registrado na solicitação/);
  assert.match(sent[0][1].text, /entrará automaticamente nesse grupo/);
});
