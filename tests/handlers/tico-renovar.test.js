'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const billing = require('../../src/handlers/cobranca');

const OWNER = '5511999999999@s.whatsapp.net';
const GROUP = '120363000000000001@g.us';
const COMMUNITY = 'COM-AB12CD34';
const PARENT = '120363000000009999@g.us';
const DEST = '120363000000000008@g.us';

function createFixture({
  groupSubscriptions = [],
  communitySubscriptions = [],
  invite = null,
  pending = null,
  transferReservation = { reserved: true },
  dedicatedJid = OWNER,
  wrongDestination = false,
  completeFailure = false,
} = {}) {
  const sent = [];
  const payments = [];
  const inviteUpdates = [];
  const transferCalls = [];
  const models = {
    Subscription: {
      find: async () => groupSubscriptions,
    },
    InviteIntent: {
      findOne: async () => invite,
      updateOne: async (...args) => inviteUpdates.push(args),
    },
    Payment: {
      findOne: async () => pending,
      create: async values => {
        values._id = 'payment-' + payments.length;
        payments.push(values);
        return values;
      },
      findOneAndUpdate: async (filter, update) => {
        const row = payments.find(p => p.requestId === filter.requestId && p.status === filter.status);
        if (!row) return null;
        Object.assign(row, update.$set);
        return row;
      },
      updateOne: async (filter, update) => {
        const row = payments.find(p => p._id === filter._id && p.status === filter.status);
        if (row) Object.assign(row, update.$set);
        return { matchedCount: row ? 1 : 0 };
      },
    },
  };
  const communityRuntime = {
    getCommunitySubscription: async id => communitySubscriptions.find(c => c.communityId === id),
    activateCommunitySubscription: async () => null,
    listCommunitySubscriptionsForOwner: async () => communitySubscriptions,
    reserveFreeGroupTransfer: async values => {
      transferCalls.push({ operation: 'reserve', values });
      if (transferReservation.reserved) {
        const community = communitySubscriptions.find(c => c.communityId === values.communityId);
        if (community) community.freeGroupTransferPendingRequestId = values.requestId;
      }
      return transferReservation;
    },
    completeFreeGroupTransfer: async values => {
      transferCalls.push({ operation: 'complete', values });
      return { completed: !completeFailure };
    },
    releaseFreeGroupTransferReservation: async values => {
      transferCalls.push({ operation: 'release', values });
      return { released: true };
    },
  };
  const sock = {
    user: { id: dedicatedJid },
    groupGetInviteInfo: async () => ({ id: DEST, subject: 'Novo grupo', linkedParent: wrongDestination ? '123@g.us' : PARENT }),
    groupMetadata: async id => id === PARENT ? { id, isCommunity: true } : { id, subject: 'Novo grupo', linkedParent: PARENT },
    groupFetchAllParticipating: async () => ({ [GROUP]: {} }),
    groupAcceptInvite: async () => DEST,
    groupLeave: async () => {},
    sendMessage: async (...args) => {
      sent.push(args);
      return { key: { id: 'sent-' + sent.length } };
    },
  };

  async function run(caption, options = {}) {
    return billing.handleBillingMessage(sock, {}, {
      jid: OWNER,
      caption,
      senderJid: OWNER,
      isPrivate: options.isPrivate ?? true,
      prefixes: ['!'],
      models,
      communityRuntime,
      communityGroupManager: { async transferCommunityGroup(values) { transferCalls.push({ operation: 'transfer', values }); return { ok: true }; } },
    });
  }

  return { sent, payments, inviteUpdates, transferCalls, models, run };
}

test('!renovar sem duração renova o plano Básico por um mês', async () => {
  const fixture = createFixture({
    groupSubscriptions: [{
      groupId: GROUP,
      plan: 'basic',
      status: 'active',
      expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    }],
  });

  assert.equal(await fixture.run('!renovar'), true);
  assert.equal(fixture.payments.length, 1);
  assert.equal(fixture.payments[0].kind, 'renewal');
  assert.equal(fixture.payments[0].plan, 'basic');
  assert.equal(fixture.payments[0].groupId, GROUP);
  assert.equal(fixture.payments[0].durationMonths, 1);
  assert.equal(fixture.payments[0].amountCents, 499);
  assert.match(fixture.sent[0][1].text, /R\$\s*4,99/);
});

test('!renovar 60d aplica dois meses ao Tico VIP e cobra o total', async () => {
  const fixture = createFixture({
    groupSubscriptions: [{
      groupId: GROUP,
      plan: 'support',
      status: 'active',
      expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    }],
  });

  await fixture.run('!renovar 60d');
  assert.equal(fixture.payments[0].plan, 'support');
  assert.equal(fixture.payments[0].durationMonths, 2);
  assert.equal(fixture.payments[0].amountCents, 1260);
  assert.equal(fixture.payments[0].baseAmountCents, 1398);
  assert.equal(fixture.payments[0].discountPercent, 10);
  assert.equal(fixture.payments[0].discountAmountCents, 138);
  assert.match(fixture.sent[0][1].text, /R\$\s*12,60/);
  assert.match(fixture.sent[0][1].text, /Você ganhou 10% de desconto/);
  assert.ok(fixture.sent[0][1].text.includes('Período contratado: *2 meses*.'));
});

test('!renovar 1a renova comunidade por 12 meses mantendo os mesmos identificadores', async () => {
  const fixture = createFixture({
    communitySubscriptions: [{
      communityId: COMMUNITY,
      instanceId: 'community-ab12cd34',
      ownerJid: OWNER,
      ownerAliases: [OWNER],
      status: 'active',
      expiresAt: new Date('2027-01-18T20:00:00.000Z'),
      amountCents: 1190,
    }],
  });

  await fixture.run('!renovar 1a ' + COMMUNITY);
  assert.equal(fixture.payments.length, 1);
  assert.equal(fixture.payments[0].kind, 'community');
  assert.equal(fixture.payments[0].plan, 'community');
  assert.equal(fixture.payments[0].communityId, COMMUNITY);
  assert.equal(fixture.payments[0].instanceId, 'community-ab12cd34');
  assert.equal(fixture.payments[0].durationMonths, 12);
  assert.equal(fixture.payments[0].amountCents, 10000);
  assert.equal(fixture.payments[0].baseAmountCents, 14280);
  assert.equal(fixture.payments[0].discountPercent, 30);
  assert.equal(fixture.payments[0].discountAmountCents, 4280);
  assert.equal(fixture.payments[0].originalAmountCents, 23880);
  assert.match(fixture.sent[0][1].text, /R\$\s*100,00/);
  assert.match(fixture.sent[0][1].text, /Você ganhou 30% de desconto/);
  assert.match(fixture.sent[0][1].text, /R\$\s*238,80/);
});

test('solicita o ID quando o responsável possui mais de uma assinatura', async () => {
  const fixture = createFixture({
    groupSubscriptions: [{
      groupId: GROUP,
      plan: 'basic',
      status: 'active',
      expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    }],
    communitySubscriptions: [{
      communityId: COMMUNITY,
      instanceId: 'community-ab12cd34',
      ownerJid: OWNER,
      status: 'active',
      expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    }],
  });

  await fixture.run('!renovar 2m');
  assert.equal(fixture.payments.length, 0);
  assert.match(fixture.sent[0][1].text, /ESCOLHA A ASSINATURA/);
  assert.ok(fixture.sent[0][1].text.includes(GROUP));
  assert.ok(fixture.sent[0][1].text.includes(COMMUNITY));
});

test('não aceita 36d e não cria cobrança', async () => {
  const fixture = createFixture({
    groupSubscriptions: [{
      groupId: GROUP,
      plan: 'basic',
      status: 'active',
      expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    }],
  });

  await fixture.run('!renovar 36d');
  assert.equal(fixture.payments.length, 0);
  assert.match(fixture.sent[0][1].text, /DURAÇÃO DE RENOVAÇÃO INVÁLIDA/);
  assert.match(fixture.sent[0][1].text, /36d/);
});

test('bloqueia cobrança duplicada enquanto há uma renovação em andamento', async () => {
  const fixture = createFixture({
    groupSubscriptions: [{
      groupId: GROUP,
      plan: 'basic',
      status: 'active',
      expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    }],
    pending: { requestId: 'TK-AB12CD34', status: 'pending_review', plan: 'basic' },
  });

  await fixture.run('!renovar 3m');
  assert.equal(fixture.payments.length, 0);
  assert.match(fixture.sent[0][1].text, /RENOVAÇÃO JÁ SOLICITADA/);
  assert.match(fixture.sent[0][1].text, /TK-AB12CD34/);
});

test('grupo vencido exige convite atualizado antes de gerar a renovação', async () => {
  const expired = {
    groupId: GROUP,
    plan: 'support',
    status: 'expired',
    expiresAt: new Date('2026-12-10T20:00:00.000Z'),
  };
  const withoutInvite = createFixture({ groupSubscriptions: [expired] });
  await withoutInvite.run('!renovar 2m ' + GROUP);
  assert.equal(withoutInvite.payments.length, 0);
  assert.match(withoutInvite.sent[0][1].text, /CONVITE NECESSÁRIO PARA REATIVAR/);

  const invite = {
    _id: 'invite-1',
    groupId: GROUP,
    inviteCode: 'AbCdEf_123456',
    inviteLink: 'https://chat.whatsapp.com/AbCdEf_123456',
    inviteExpiresAt: new Date('2027-01-18T20:00:00.000Z'),
  };
  const withInvite = createFixture({ groupSubscriptions: [expired], invite });
  await withInvite.run('!renovar 2m ' + GROUP);
  assert.equal(withInvite.payments.length, 1);
  assert.equal(withInvite.payments[0].kind, 'new');
  assert.equal(withInvite.payments[0].plan, 'support');
  assert.equal(withInvite.payments[0].durationMonths, 2);
  assert.equal(withInvite.payments[0].amountCents, 1260);
  assert.equal(withInvite.payments[0].inviteCode, invite.inviteCode);
  assert.equal(withInvite.inviteUpdates.length, 1);
});

test('!pagamento comunidade com ID antigo direciona para !renovar', async () => {
  const fixture = createFixture();
  await fixture.run('!pagamento comunidade ' + COMMUNITY);
  assert.equal(fixture.payments.length, 0);
  assert.match(fixture.sent[0][1].text, /USE O COMANDO DE RENOVAÇÃO/);
  assert.match(fixture.sent[0][1].text, /!renovar 1m COM-AB12CD34/);
});

test('nova contratação comunitária não duplica uma assinatura já existente', async () => {
  const fixture = createFixture({
    communitySubscriptions: [{
      communityId: COMMUNITY,
      instanceId: 'community-ab12cd34',
      ownerJid: OWNER,
      status: 'active',
      expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    }],
  });

  await fixture.run('!pagamento comunidade');
  assert.equal(fixture.payments.length, 0);
  assert.match(fixture.sent[0][1].text, /ASSINATURA COMUNITÁRIA ENCONTRADA/);
  assert.match(fixture.sent[0][1].text, /!renovar COM-AB12CD34/);
});

test('nova contratação Tico VIP por dois meses aplica 10% e registra a economia', async () => {
  const fixture = createFixture();
  await fixture.run('!pagamento vip 2m');

  assert.equal(fixture.payments.length, 1);
  assert.equal(fixture.payments[0].kind, 'new');
  assert.equal(fixture.payments[0].plan, 'support');
  assert.equal(fixture.payments[0].durationMonths, 2);
  assert.equal(fixture.payments[0].baseAmountCents, 1398);
  assert.equal(fixture.payments[0].discountPercent, 10);
  assert.equal(fixture.payments[0].discountAmountCents, 138);
  assert.equal(fixture.payments[0].amountCents, 1260);
  assert.match(fixture.sent[0][1].text, /Você ganhou 10% de desconto/);
  assert.match(fixture.sent[0][1].text, /R\$\s*12,60/);
});

test('nova contratação Básica por três meses aplica 15% e mantém o valor mensal', async () => {
  const fixture = createFixture();
  await fixture.run('!pagamento basico 3m');

  assert.equal(fixture.payments.length, 1);
  assert.equal(fixture.payments[0].plan, 'basic');
  assert.equal(fixture.payments[0].durationMonths, 3);
  assert.equal(fixture.payments[0].baseAmountCents, 1497);
  assert.equal(fixture.payments[0].discountPercent, 15);
  assert.equal(fixture.payments[0].discountAmountCents, 227);
  assert.equal(fixture.payments[0].amountCents, 1270);
  assert.match(fixture.sent[0][1].text, /Você ganhou 15% de desconto/);
  assert.match(fixture.sent[0][1].text, /R\$\s*12,70/);
});

test('Tico VIP Comunidade conclui automaticamente transferência gratuita com reserva semanal', async () => {
  const community = {
    communityId: COMMUNITY,
    instanceId: 'community-ab12cd34',
    ownerJid: OWNER,
    ownerAliases: [OWNER],
    dedicatedJid: OWNER,
    whatsappCommunityId: '120363000000009999@g.us',
    status: 'active',
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    groups: [{ groupId: GROUP, groupName: 'Grupo antigo' }],
  };
  const fixture = createFixture({ communitySubscriptions: [community] });
  await fixture.run('!transferirgrupo ' + GROUP + ' https://chat.whatsapp.com/AbCdEf_123456');

  assert.equal(fixture.payments.length, 1);
  assert.equal(fixture.payments[0].kind, 'transfer');
  assert.equal(fixture.payments[0].plan, 'transfer');
  assert.equal(fixture.payments[0].amountCents, 0);
  assert.equal(fixture.payments[0].freeTransfer, true);
  assert.equal(fixture.payments[0].freeTransferCommunityId, COMMUNITY);
  assert.equal(fixture.payments[0].status, 'approved');
  assert.equal(fixture.payments[0].fulfillmentStatus, 'completed');
  assert.equal(fixture.payments[0].reviewedBy, 'automatic_free_transfer');
  assert.equal(fixture.payments[0].inviteCode, 'AbCdEf_123456');
  assert.deepEqual(fixture.transferCalls.map(call => call.operation), ['reserve', 'transfer', 'complete']);
  assert.match(fixture.sent[0][1].text, /transferência de grupo gratuita/);
  assert.match(fixture.sent[0][1].text, /Não faça PIX/);
});

test('não concede outra transferência comunitária gratuita antes de completar 7 dias', async () => {
  const community = {
    communityId: COMMUNITY,
    instanceId: 'community-ab12cd34',
    ownerJid: OWNER,
    ownerAliases: [OWNER],
    dedicatedJid: OWNER,
    whatsappCommunityId: '120363000000009999@g.us',
    status: 'active',
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    groups: [{ groupId: GROUP, groupName: 'Grupo antigo' }],
  };
  const fixture = createFixture({
    communitySubscriptions: [community],
    transferReservation: {
      reserved: false,
      reason: 'WEEKLY_LIMIT',
      nextAvailableAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
    },
  });
  await fixture.run('!transferirgrupo ' + GROUP + ' https://chat.whatsapp.com/AbCdEf_123456');

  assert.equal(fixture.payments.length, 0);
  assert.equal(fixture.transferCalls[0].operation, 'reserve');
  assert.match(fixture.sent[0][1].text, /BENEFÍCIO SEMANAL INDISPONÍVEL/);
  assert.match(fixture.sent[0][1].text, /disponível novamente em/);
  assert.doesNotMatch(fixture.sent[0][1].text, /R\$ 1,99/);
});

test('!renovar continua restrito ao privado', async () => {
  const fixture = createFixture();
  await fixture.run('!renovar 2m', { isPrivate: false });
  assert.equal(fixture.payments.length, 0);
  assert.match(fixture.sent[0][1].text, /ATENDIMENTO NO PRIVADO/);
});

 test('destino fora da comunidade não cria pedido nem reserva gratuita', async () => {
   const community = { communityId: COMMUNITY, instanceId: 'community-ab12cd34', ownerJid: OWNER, ownerAliases: [OWNER], dedicatedJid: OWNER, whatsappCommunityId: PARENT, status: 'active', expiresAt: new Date(Date.now()+86400000), groups: [{ groupId: GROUP }] };
   const f = createFixture({ communitySubscriptions: [community], wrongDestination: true });
   await f.run('!transferirgrupo ' + GROUP + ' https://chat.whatsapp.com/AbCdEf_123456');
   assert.equal(f.payments.length, 0); assert.equal(f.transferCalls.length, 0); assert.match(f.sent[0][1].text, /DESTINO N.O CONFIRMADO/);
 });

test('transferência gratuita com mutação parcial não libera reserva nem repete mudança', async () => {
  const community={communityId:COMMUNITY,instanceId:'community-ab12cd34',ownerJid:OWNER,ownerAliases:[OWNER],dedicatedJid:OWNER,whatsappCommunityId:PARENT,status:'active',expiresAt:new Date(Date.now()+86400000),groups:[{groupId:GROUP}]};
  const f=createFixture({communitySubscriptions:[community],completeFailure:true});await f.run('!transferirgrupo '+GROUP+' https://chat.whatsapp.com/AbCdEf_123456');
  assert.equal(f.payments.length,1);assert.equal(f.payments[0].status,'approved');assert.equal(f.payments[0].fulfillmentStatus,'processing');assert.equal(f.payments[0].fulfillmentBlocked,true);assert.equal(f.payments[0].fulfillmentRetryAllowed,false);assert.deepEqual(f.transferCalls.map(c=>c.operation),['reserve','transfer','complete']);
});
