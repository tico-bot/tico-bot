'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const billing = require('../../src/handlers/cobranca');

test('aprova transferência gratuita do Comunidade e consome a reserva semanal atomicamente', async () => {
  const adminJid = '5565993354137@s.whatsapp.net';
  const ownerJid = '5511999999999@s.whatsapp.net';
  const communityId = 'COM-AB12CD34';
  const dedicatedJid = '5511888888888@s.whatsapp.net';
  const originGroupId = '120363000000000001@g.us';
  const destinationGroupId = '120363000000000002@g.us';
  const parentCommunityId = '120363000000009999@g.us';
  const payment = {
    _id: 'payment-free-transfer',
    requestId: 'TK-FREE1234',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    kind: 'transfer',
    plan: 'transfer',
    amountCents: 0,
    groupId: originGroupId,
    inviteCode: 'AbCdEf_123456',
    inviteLink: 'https://chat.whatsapp.com/AbCdEf_123456',
    freeTransfer: true,
    freeTransferCommunityId: communityId,
    status: 'pending_review',
  };
  const community = {
    communityId,
    ownerJid,
    ownerAliases: [ownerJid],
    status: 'active',
    expiresAt: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000),
    dedicatedJid,
    whatsappCommunityId: parentCommunityId,
    whatsappCommunityName: 'Comunidade original',
    groups: [{ groupId: originGroupId, groupName: 'Grupo antigo' }],
    freeGroupTransferPendingRequestId: payment.requestId,
  };
  const paymentUpdates = [];
  const sent = [];
  let transferInput = null;
  let completionInput = null;
  const runtime = {
    getCommunitySubscription: async () => community,
    activateCommunitySubscription: async () => null,
    completeFreeGroupTransfer: async values => {
      completionInput = values;
      return { completed: true, idempotent: true };
    },
  };
  const groupManager = {
    transferCommunityGroup: async values => {
      transferInput = values;
      community.groups = [{ groupId: destinationGroupId, groupName: 'Grupo novo' }];
      community.lastFreeGroupTransferRequestId = payment.requestId;
      community.freeGroupTransferPendingRequestId = undefined;
      return { ok: true, subscription: community };
    },
  };
  const models = {
    Payment: {
      findOneAndUpdate: async () => ({ ...payment, status: 'processing' }),
      updateOne: async (filter, update) => paymentUpdates.push({ filter, update }),
    },
    Subscription: {},
  };
  const sock = {
    user: { id: dedicatedJid },
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => ({ id: destinationGroupId, subject: 'Grupo novo' }),
    groupFetchAllParticipating: async () => ({}),
    groupAcceptInvite: async () => destinationGroupId,
    groupMetadata: async groupId => groupId === destinationGroupId
      ? { linkedParent: parentCommunityId, subject: 'Grupo novo' }
      : { isCommunity: true, subject: 'Comunidade original' },
    communityMetadata: async () => ({ isCommunity: true, subject: 'Comunidade original' }),
    groupLeave: async () => {},
  };

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: adminJid,
    caption: '!confirmarpagamento ' + payment.requestId,
    senderJid: adminJid,
    isPrivate: true,
    prefixes: ['!'],
    models,
    communityRuntime: runtime,
    communityGroupManager: groupManager,
  });

  assert.equal(handled, true);
  assert.equal(transferInput.communityId, communityId);
  assert.equal(transferInput.originGroupId, originGroupId);
  assert.equal(transferInput.destinationGroupId, destinationGroupId);
  assert.equal(transferInput.parentCommunityId, parentCommunityId);
  assert.equal(transferInput.requestId, payment.requestId);
  assert.equal(completionInput.communityId, communityId);
  assert.equal(completionInput.requestId, payment.requestId);
  assert.equal(community.lastFreeGroupTransferRequestId, payment.requestId);
  assert.deepEqual(community.groups.map(group => group.groupId), [destinationGroupId]);
  assert.equal(paymentUpdates.some(item => item.update.$set.status === 'approved'), true);
  assert.equal(sent.some(call => call[0] === ownerJid && call[1].text.includes('Tico VIP Comunidade foi concluída sem custo')), true);
});

test('recusar transferência gratuita libera a reserva sem consumir a semana', async () => {
  const adminJid = '5565993354137@s.whatsapp.net';
  const ownerJid = '5511999999999@s.whatsapp.net';
  const payment = {
    _id: 'payment-free-transfer-rejected',
    requestId: 'TK-FREE5678',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    kind: 'transfer',
    plan: 'transfer',
    amountCents: 0,
    groupId: '120363000000000001@g.us',
    freeTransfer: true,
    freeTransferCommunityId: 'COM-AB12CD34',
    status: 'pending_review',
  };
  let released = null;
  const models = {
    Payment: {
      findOneAndUpdate: async () => ({ ...payment, status: 'rejected' }),
    },
    Subscription: {},
  };
  const runtime = {
    getCommunitySubscription: async () => null,
    activateCommunitySubscription: async () => null,
    releaseFreeGroupTransferReservation: async values => {
      released = values;
      return { released: true };
    },
  };
  const sock = { sendMessage: async () => {} };

  await billing.handleBillingMessage(sock, {}, {
    jid: adminJid,
    caption: '!recusarpagamento ' + payment.requestId,
    senderJid: adminJid,
    isPrivate: true,
    prefixes: ['!'],
    models,
    communityRuntime: runtime,
  });

  assert.deepEqual(released, {
    communityId: payment.freeTransferCommunityId,
    requestId: payment.requestId,
  });
});

test('aprovação da renovação de grupo acrescenta todos os meses e mantém o preço mensal', async () => {
  const adminJid = '5565993354137@s.whatsapp.net';
  const ownerJid = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000001@g.us';
  const currentExpiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const payment = {
    _id: 'payment-renewal-3m',
    requestId: 'TK-RENEW123',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    kind: 'renewal',
    plan: 'support',
    amountCents: 1780,
    durationMonths: 3,
    groupId,
    status: 'processing',
  };
  const current = {
    groupId,
    ownerJid,
    plan: 'support',
    amountCents: 699,
    status: 'active',
    expiresAt: currentExpiry,
    lastPaymentRequestId: 'TK-OLD1234',
  };
  let subscriptionUpdate = null;
  const paymentUpdates = [];
  const sent = [];
  const models = {
    Payment: {
      findOneAndUpdate: async () => ({ ...payment, status: 'processing' }),
      updateOne: async (filter, update) => paymentUpdates.push({ filter, update }),
    },
    Subscription: {
      findOne: async () => current,
      findOneAndUpdate: async (filter, update) => {
        subscriptionUpdate = { filter, update };
        return { ...current, ...update.$set };
      },
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const expectedExpiry = billing.addCalendarMonths(currentExpiry, 3);

  const handled = await billing.handleBillingMessage(sock, {}, {
    jid: adminJid,
    caption: '!confirmarpagamento TK-RENEW123',
    senderJid: adminJid,
    isPrivate: true,
    prefixes: ['!'],
    models,
  });

  assert.equal(handled, true);
  assert.equal(subscriptionUpdate.filter.groupId, groupId);
  assert.equal(subscriptionUpdate.update.$set.amountCents, 699);
  assert.equal(subscriptionUpdate.update.$set.plan, 'support');
  assert.equal(subscriptionUpdate.update.$set.status, 'active');
  assert.equal(subscriptionUpdate.update.$set.lastPaymentRequestId, payment.requestId);
  assert.ok(Math.abs(subscriptionUpdate.update.$set.expiresAt.getTime() - expectedExpiry.getTime()) < 2000);
  assert.equal(paymentUpdates.some(item => item.update.$set.status === 'approved'), true);
  assert.equal(sent.some(call => call[0] === ownerJid && /3 meses/.test(call[1].text)), true);
});

test('renovação aprovada após vencimento aguarda convite e aplica todo o período pago', async () => {
  const adminJid = '5565993354137@s.whatsapp.net';
  const ownerJid = '5511999999999@s.whatsapp.net';
  const groupId = '120363000000000002@g.us';
  const payment = {
    _id: 'payment-renewal-expired',
    requestId: 'TK-EXPIRED2M',
    ownerJid,
    ownerAliases: [ownerJid],
    ownerPhone: '5511999999999',
    ownerName: 'Cliente',
    kind: 'renewal',
    plan: 'support',
    amountCents: 1260,
    durationMonths: 2,
    groupId,
    status: 'pending_review',
    fulfillmentStatus: 'not_required',
  };
  const subscription = {
    groupId,
    ownerJid,
    plan: 'support',
    amountCents: 699,
    status: 'expired',
    expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    lastPaymentRequestId: 'TK-OLD1234',
  };
  let paymentState = { ...payment };
  let subscriptionUpdate = null;
  const paymentUpdates = [];
  const inviteUpdates = [];
  const sent = [];
  const models = {
    Payment: {
      findOne: async query => {
        if (query.kind === 'new') return null;
        if (query.kind === 'renewal' &&
            query.groupId === groupId &&
            query.status === 'approved' &&
            query.fulfillmentStatus === 'awaiting_invite') return paymentState;
        return null;
      },
      findOneAndUpdate: async (filter, update) => {
        paymentState = { ...paymentState, ...update.$set };
        return paymentState;
      },
      updateOne: async (filter, update) => {
        paymentUpdates.push({ filter, update });
        paymentState = { ...paymentState, ...update.$set };
      },
    },
    InviteIntent: {
      findOneAndUpdate: async (...args) => {
        inviteUpdates.push(args);
        return { _id: 'invite-renewal-after-expiry' };
      },
      updateOne: async (...args) => inviteUpdates.push(args),
    },
    Subscription: {
      findOne: async () => subscription,
      findOneAndUpdate: async (filter, update) => {
        subscriptionUpdate = { filter, update };
        return { ...subscription, ...update.$set };
      },
    },
  };
  const sock = {
    sendMessage: async (...args) => sent.push(args),
    groupGetInviteInfo: async () => ({ id: groupId, subject: 'Grupo Renovado' }),
    groupFetchAllParticipating: async () => ({}),
    groupAcceptInvite: async () => groupId,
  };

  const approval = await billing.handleBillingMessage(sock, {}, {
    jid: adminJid,
    caption: '!confirmarpagamento TK-EXPIRED2M',
    senderJid: adminJid,
    isPrivate: true,
    prefixes: ['!'],
    models,
  });

  assert.equal(approval, true);
  assert.equal(paymentState.status, 'approved');
  assert.equal(paymentState.fulfillmentStatus, 'awaiting_invite');
  assert.equal(subscriptionUpdate, null);
  assert.match(sent.find(call => call[0] === ownerJid)[1].text, /convite atualizado/i);

  const expectedExpiry = billing.addCalendarMonths(new Date(), 2);
  const reactivation = await billing.handleBillingMessage(sock, {}, {
    jid: ownerJid,
    caption: 'https://chat.whatsapp.com/AbCdEf_123456',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
    models,
  });

  assert.equal(reactivation, true);
  assert.equal(subscriptionUpdate.filter.groupId, groupId);
  assert.equal(subscriptionUpdate.update.$set.amountCents, 699);
  assert.equal(subscriptionUpdate.update.$set.lastPaymentRequestId, payment.requestId);
  assert.ok(Math.abs(subscriptionUpdate.update.$set.expiresAt.getTime() - expectedExpiry.getTime()) < 2000);
  assert.equal(paymentState.status, 'approved');
  assert.equal(paymentState.fulfillmentStatus, 'completed');
  assert.equal(sent.some(call => call[0] === ownerJid && /2 meses/.test(call[1].text)), true);
  assert.equal(inviteUpdates.length, 2);
});

test('Pix confirmado uma vez: falha de ativação preserva conferência, retomada segura não cobra de novo', async () => {
  const adminJid = '5565993354137@s.whatsapp.net', ownerJid='5511999999999@s.whatsapp.net', groupId='120363000000000001@g.us';
  const payment={ _id:'verified-retry',requestId:'TK-A1B2C3D4',ownerJid,ownerAliases:[ownerJid],kind:'renewal',plan:'basic',amountCents:499,durationMonths:1,groupId,status:'pending_review' };
  const expiry=new Date(Date.now()+86400000*20); const subscription={groupId,ownerJid,plan:'basic',status:'active',expiresAt:expiry,amountCents:499};
  let attempts=0; const sent=[];
  const models={Payment:{async findOneAndUpdate(filter,update){ if(payment.status!==filter.status || (filter.fulfillmentBlocked===true&&!payment.fulfillmentBlocked))return null; Object.assign(payment,update.$set); if(update.$inc) payment.fulfillmentAttempts=(payment.fulfillmentAttempts||0)+1;return {...payment};}, async updateOne(filter,update){if(payment.status===filter.status)Object.assign(payment,update.$set);}},Subscription:{findOne:async()=>subscription,findOneAndUpdate:async(_filter,update)=>{attempts++;if(attempts===1)throw Error('db temporarily unavailable');Object.assign(subscription,update.$set);return subscription;}}};
  const sock={sendMessage:async(...args)=>sent.push(args)}; const run=caption=>billing.handleBillingMessage(sock,{}, {jid:adminJid,caption,senderJid:adminJid,isPrivate:true,prefixes:['!'],models});
  await run('!confirmarpagamento '+payment.requestId); const verifiedAt=payment.reviewedAt;
  assert.ok(verifiedAt instanceof Date);assert.equal(payment.status,'approved');assert.equal(payment.fulfillmentStatus,'processing');assert.equal(payment.fulfillmentBlocked,true);assert.equal(payment.fulfillmentRetryAllowed,true);assert.ok(payment.fulfillmentRetryAt instanceof Date);
  await run('!confirmarpagamento '+payment.requestId);assert.equal(attempts,1);
  await run('!retomarativacao '+payment.requestId);assert.equal(attempts,2);assert.equal(payment.status,'approved');assert.equal(payment.fulfillmentStatus,'completed');assert.equal(payment.fulfillmentBlocked,false);assert.equal(payment.reviewedAt,verifiedAt);assert.equal(subscription.expiresAt.getTime(),billing.addCalendarMonths(expiry,1).getTime());
});
