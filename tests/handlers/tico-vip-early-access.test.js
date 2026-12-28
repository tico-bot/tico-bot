'use strict';

const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../helpers/texto-formatado');
const test = require('node:test');
const vip = require('../../src/handlers/tico-vip');
const billing = require('../../src/handlers/cobranca');

const now = new Date('2026-12-18T12:00:00.000Z');
const ownerJid = '5511999999999@s.whatsapp.net';
const communityOwner = '5511888888888@s.whatsapp.net';

test('reconhece o comando administrativo de acesso antecipado', () => {
  assert.deepEqual(vip.parseVipCommand('!vipnovidade Nova função disponível para teste.'), {
    prefix: '!',
    name: 'vipnovidade',
    rawArgs: 'Nova função disponível para teste.',
  });
});

test('envia uma novidade antecipada uma única vez a cada titular VIP ativo', async () => {
  const sent = [];
  const sock = { async sendMessage(...args) { sent.push(args); } };
  const models = {
    billing: {
      Subscription: {
        async find() {
          return [{
            ownerJid,
            ownerName: 'Cliente VIP',
            plan: 'support',
            status: 'active',
            expiresAt: new Date('2027-01-18T12:00:00.000Z'),
            groupId: '120363000000000001@g.us',
          }];
        },
      },
    },
    communityRuntime: {
      async listAllCommunitySubscriptions() {
        return [{
          ownerJid,
          status: 'active',
          expiresAt: new Date('2027-01-18T12:00:00.000Z'),
          communityId: 'COM-AB12CD34',
          groups: [{ groupId: '120363000000000002@g.us' }],
        }, {
          ownerJid: communityOwner,
          status: 'active',
          expiresAt: new Date('2027-01-18T12:00:00.000Z'),
          dedicatedNumber: null,
          communityId: 'COM-CD34EF56',
        }, {
          ownerJid: '5511777777777@s.whatsapp.net',
          status: 'expired',
          expiresAt: new Date('2026-12-17T12:00:00.000Z'),
        }];
      },
    },
  };

  const handled = await vip.handleAdminCommand(
    sock,
    {},
    'admin@s.whatsapp.net',
    {
      name: 'vipnovidade',
      prefix: '!',
      rawArgs: 'A nova ferramenta já está disponível para clientes VIP testarem.',
    },
    { ...models, now, lifetimeGrants: [] },
  );

  assert.equal(handled, true);
  const recipientMessages = sent.filter(([jid]) => jid !== 'admin@s.whatsapp.net');
  assert.deepEqual(recipientMessages.map(([jid]) => jid).sort(), [communityOwner, ownerJid].sort());
  assert.equal(recipientMessages.length, 2);
  assert.match(recipientMessages[0][1].text, /ACESSO ANTECIPADO VIP/);
  assert.match(recipientMessages[0][1].text, /nova ferramenta/iu);
  assert.match(juntarContinuacoesVisuais(sent.at(-1)[1].text), /Destinatários elegíveis: \*2\*/);
  assert.match(juntarContinuacoesVisuais(sent.at(-1)[1].text), /Entregas confirmadas pelo socket: \*2\*/);
});

test('não dispara comunicado se o conteúdo estiver vazio ou for muito curto', async () => {
  const sent = [];
  const sock = { async sendMessage(...args) { sent.push(args); } };
  let recipientLookup = 0;
  const handled = await vip.handleAdminCommand(
    sock,
    {},
    'admin@s.whatsapp.net',
    { name: 'vipnovidade', prefix: '!', rawArgs: 'teste' },
    {
      billing: { Subscription: { async find() { recipientLookup += 1; return []; } } },
      communityRuntime: { async listAllCommunitySubscriptions() { recipientLookup += 1; return []; } },
    },
  );

  assert.equal(handled, true);
  assert.equal(recipientLookup, 0);
  assert.equal(sent.length, 1);
  assert.match(juntarContinuacoesVisuais(sent[0][1].text), /pelo menos 10/);
});

test('continua a entrega para titulares válidos mesmo quando uma fonte falha', async () => {
  const sent = [];
  const sock = { async sendMessage(...args) { sent.push(args); } };
  const handled = await vip.handleAdminCommand(
    sock,
    {},
    'admin@s.whatsapp.net',
    { name: 'vipnovidade', prefix: '!', rawArgs: 'Uma novidade exclusiva será liberada hoje para os clientes VIP.' },
    {
      now,
      billing: { Subscription: { async find() { throw new Error('billing unavailable'); } } },
      communityRuntime: {
        async listAllCommunitySubscriptions() {
          return [{
            ownerJid: communityOwner,
            status: 'active',
            expiresAt: new Date('2027-01-18T12:00:00.000Z'),
          }];
        },
      },
    },
  );

  assert.equal(handled, true);
  assert.ok(sent.some(([jid]) => jid === communityOwner));
  assert.match(juntarContinuacoesVisuais(sent.at(-1)[1].text), /fontes de assinaturas falharam/);
});



test('roteia !vipnovidade pelo fluxo administrativo privado e bloqueia utilizadores comuns', async () => {
  const adminJid = '5565993354137@s.whatsapp.net';
  const ordinaryJid = '5511777777777@s.whatsapp.net';
  const sent = [];
  let communityLookups = 0;
  const sock = { async sendMessage(...args) { sent.push(args); } };
  const models = {
    Subscription: {
      async find() {
        return [{
          ownerJid,
          plan: 'support',
          status: 'active',
          expiresAt: new Date('2027-01-18T12:00:00.000Z'),
        }];
      },
    },
  };
  const communityRuntime = {
    async listAllCommunitySubscriptions() {
      communityLookups += 1;
      return [];
    },
  };

  const denied = await billing.handleBillingMessage(sock, {}, {
    jid: ordinaryJid,
    senderJid: ordinaryJid,
    caption: '!vipnovidade A nova função está disponível antes da divulgação geral.',
    isPrivate: true,
    prefixes: ['!'],
    models,
    communityRuntime,
  });
  assert.equal(denied, true);
  assert.equal(communityLookups, 0);
  assert.match(juntarContinuacoesVisuais(sent.at(-1)[1].text), /ACESSO RESTRITO/);

  const groupDenied = await billing.handleBillingMessage(sock, {}, {
    jid: '120363000000000001@g.us',
    senderJid: adminJid,
    caption: '!vipnovidade A nova função está disponível antes da divulgação geral.',
    isPrivate: false,
    prefixes: ['!'],
    models,
    communityRuntime,
  });
  assert.equal(groupDenied, true);
  assert.equal(communityLookups, 0);
  assert.match(juntarContinuacoesVisuais(sent.at(-1)[1].text), /no privado do responsável/i);

  const sentBefore = sent.length;
  const allowed = await billing.handleBillingMessage(sock, {}, {
    jid: adminJid,
    senderJid: adminJid,
    caption: '!vipnovidade A nova função está disponível antes da divulgação geral.',
    isPrivate: true,
    prefixes: ['!'],
    models,
    communityRuntime,
  });
  assert.equal(allowed, true);
  assert.equal(communityLookups, 1);
  assert.ok(sent.length > sentBefore + 1);
  assert.ok(sent.some(([jid, payload]) => jid === ownerJid && /ACESSO ANTECIPADO VIP/u.test(payload.text)));
});
