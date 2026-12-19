'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  parseCommunityCommand,
  handleCommunityMessage,
} = require('../../src/handlers/tico-vip-comunidade');

const ownerJid = '5511999999999@s.whatsapp.net';
const groupJid = '120363000000000001@g.us';
const parentJid = '120363900000000001@g.us';
const communityId = 'COM-AB12CD34';

function subscription(overrides = {}) {
  return {
    communityId,
    ownerJid,
    ownerAliases: [ownerJid],
    status: 'active',
    expiresAt: new Date('2027-01-18T20:00:00.000Z'),
    groups: [],
    whatsappCommunityId: null,
    ...overrides,
  };
}

function createContext({
  subscriptions = [subscription()],
  isAdmin = async () => true,
  groupMetadata = {
    id: groupJid,
    subject: 'Grupo A',
    linkedParent: parentJid,
    isCommunity: false,
  },
  communityMetadata = {
    id: parentJid,
    subject: 'Comunidade A',
    isCommunity: true,
  },
  addResult = {
    ok: true,
    subscription: subscription({
      groups: [{ groupId: groupJid, groupName: 'Grupo A' }],
      whatsappCommunityId: parentJid,
      whatsappCommunityName: 'Comunidade A',
    }),
  },
  removeResult = {
    ok: true,
    subscription: subscription({ groups: [] }),
  },
} = {}) {
  const sent = [];
  const calls = {
    identity: [],
    list: 0,
    add: [],
    remove: [],
    groupMetadata: [],
    communityMetadata: [],
    admin: 0,
  };
  const sock = {
    async sendMessage(...args) { sent.push(args); },
  };
  const groupManager = {
    async listOwnedCommunitySubscriptions(identity) {
      calls.list += 1;
      return subscriptions.filter(item =>
        item.ownerJid === ownerJid ||
        (item.ownerAliases || []).some(alias => identity.aliases.includes(alias))
      );
    },
    async addCommunityGroup(args) {
      calls.add.push(args);
      return addResult;
    },
    async removeCommunityGroup(args) {
      calls.remove.push(args);
      return removeResult;
    },
  };
  const overrides = {
    groupManager,
    resolveIdentityAliases: async (ids, options) => {
      calls.identity.push({ ids, options });
      return [ownerJid];
    },
    isAdmin: async (...args) => {
      calls.admin += 1;
      return isAdmin(...args);
    },
    getGroupMetadata: async (...args) => {
      calls.groupMetadata.push(args);
      return groupMetadata;
    },
    getCommunityMetadata: async (...args) => {
      calls.communityMetadata.push(args);
      return communityMetadata;
    },
  };
  return { sock, sent, calls, groupManager, overrides };
}

test('reconhece os comandos de comunidade com prefixos permitidos', () => {
  assert.equal(parseCommunityCommand('!comunidade', ['!']).name, 'comunidade');
  assert.deepEqual(parseCommunityCommand('/comadd COM-AB12CD34', ['/']), {
    prefix: '/',
    name: 'comadd',
    args: [communityId],
  });
  assert.equal(parseCommunityCommand('!comadd COM-AB12CD34', ['/']), null);
  assert.equal(parseCommunityCommand('!comando-desconhecido', ['!']), null);
});

test('mostra as regras dos dois grupos e a espera pelo número dedicado', async () => {
  const ctx = createContext();
  const handled = await handleCommunityMessage(ctx.sock, {}, {
    jid: ownerJid,
    caption: '!comlimites',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
  }, ctx.overrides);

  assert.equal(handled, true);
  assert.match(ctx.sent[0][1].text, /até \*2 grupos\*/u);
  assert.match(ctx.sent[0][1].text, /mesma Comunidade do WhatsApp/u);
  assert.match(ctx.sent[0][1].text, /número dedicado ainda não foi adquirido/u);
});

test('vincula grupo somente após confirmar o grupo e sua Comunidade do WhatsApp', async () => {
  const ctx = createContext();
  const handled = await handleCommunityMessage(ctx.sock, {}, {
    jid: groupJid,
    caption: '!comadd ' + communityId,
    senderJid: ownerJid,
    alternateJids: [],
    isPrivate: false,
    prefixes: ['!'],
  }, ctx.overrides);

  assert.equal(handled, true);
  assert.equal(ctx.calls.admin, 1);
  assert.equal(ctx.calls.groupMetadata.length, 1);
  assert.equal(ctx.calls.communityMetadata.length, 1);
  assert.equal(ctx.calls.add.length, 1);
  assert.deepEqual(ctx.calls.add[0], {
    communityId,
    identity: { aliases: [ownerJid] },
    groupId: groupJid,
    groupName: 'Grupo A',
    parentCommunityId: parentJid,
    parentCommunityName: 'Comunidade A',
  });
  assert.match(ctx.sent[0][1].text, /foi vinculado à assinatura/u);
  assert.match(ctx.sent[0][1].text, /benefícios completos serão liberados na instância comunitária/u);
});

test('não permite vincular grupo se o remetente não for administrador', async () => {
  const ctx = createContext({ isAdmin: async () => false });
  await handleCommunityMessage(ctx.sock, {}, {
    jid: groupJid,
    caption: '!comadd ' + communityId,
    senderJid: ownerJid,
    isPrivate: false,
    prefixes: ['!'],
  }, ctx.overrides);

  assert.equal(ctx.calls.add.length, 0);
  assert.match(ctx.sent[0][1].text, /SOMENTE ADMINISTRADORES/u);
});

test('um administrador que não é titular da assinatura não consegue vincular o grupo', async () => {
  const ctx = createContext({ subscriptions: [] });
  await handleCommunityMessage(ctx.sock, {}, {
    jid: groupJid,
    caption: '!comadd ' + communityId,
    senderJid: '5511888888888@s.whatsapp.net',
    isPrivate: false,
    prefixes: ['!'],
  }, ctx.overrides);

  assert.equal(ctx.calls.groupMetadata.length, 0);
  assert.equal(ctx.calls.add.length, 0);
  assert.match(ctx.sent[0][1].text, /ASSINATURA NÃO SELECIONADA/u);
});

test('não vincula um grupo que não pertence a uma Comunidade do WhatsApp', async () => {
  const ctx = createContext({
    groupMetadata: { id: groupJid, subject: 'Grupo A', isCommunity: false },
  });
  await handleCommunityMessage(ctx.sock, {}, {
    jid: groupJid,
    caption: '!comadd ' + communityId,
    senderJid: ownerJid,
    isPrivate: false,
    prefixes: ['!'],
  }, ctx.overrides);

  assert.equal(ctx.calls.add.length, 0);
  assert.match(ctx.sent[0][1].text, /GRUPO FORA DE UMA COMUNIDADE/u);
});

test('não grava vínculo quando a metadata do pai não confirma uma Comunidade', async () => {
  const ctx = createContext({
    communityMetadata: { id: parentJid, subject: 'Não é comunidade', isCommunity: false },
  });
  await handleCommunityMessage(ctx.sock, {}, {
    jid: groupJid,
    caption: '!comadd ' + communityId,
    senderJid: ownerJid,
    isPrivate: false,
    prefixes: ['!'],
  }, ctx.overrides);

  assert.equal(ctx.calls.add.length, 0);
  assert.match(ctx.sent[0][1].text, /COMUNIDADE WHATSAPP NÃO CONFIRMADA/u);
});

test('lista somente os grupos vinculados às assinaturas do responsável', async () => {
  const ctx = createContext({
    subscriptions: [subscription({
      groups: [{ groupId: groupJid, groupName: 'Grupo A' }],
      whatsappCommunityName: 'Comunidade A',
    })],
  });
  await handleCommunityMessage(ctx.sock, {}, {
    jid: ownerJid,
    caption: '!comgrupos ' + communityId,
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
  }, ctx.overrides);

  assert.match(ctx.sent[0][1].text, /Grupo A/u);
  assert.match(ctx.sent[0][1].text, /120363000000000001@g\.us/u);
  assert.match(ctx.sent[0][1].text, /1\/2/u);
});

test('permite ao responsável remover um grupo específico pelo privado', async () => {
  const ctx = createContext({
    subscriptions: [subscription({
      groups: [{ groupId: groupJid, groupName: 'Grupo A' }],
    })],
  });
  await handleCommunityMessage(ctx.sock, {}, {
    jid: ownerJid,
    caption: '!comrem ' + communityId + ' ' + groupJid,
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
  }, ctx.overrides);

  assert.equal(ctx.calls.remove.length, 1);
  assert.deepEqual(ctx.calls.remove[0], {
    communityId,
    identity: { aliases: [ownerJid] },
    groupId: groupJid,
  });
  assert.match(ctx.sent[0][1].text, /GRUPO DESVINCULADO/u);
});

test('os comandos comunitários consultam apenas identidades validadas pelo mapeamento PN/LID', async () => {
  const ctx = createContext();
  await handleCommunityMessage(ctx.sock, {}, {
    jid: ownerJid,
    caption: '!comunidade',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
  }, ctx.overrides);

  assert.equal(ctx.calls.identity.length, 1);
  assert.deepEqual(ctx.calls.identity[0].options, { verifiedOnly: true });
});


test('registra o número dedicado somente pela conta administrativa no privado', async () => {
  const ctx = createContext();
  const profileManager = {
    async registerCommunityDedicatedNumber(args) {
      ctx.calls.registerNumber = args;
      return {
        ok: true,
        alreadyConfigured: false,
        subscription: { dedicatedNumber: '+5511999999999' },
      };
    },
  };
  const handled = await handleCommunityMessage(ctx.sock, {}, {
    jid: ownerJid,
    caption: '!comnumero ' + communityId + ' +5511999999999',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
  }, {
    ...ctx.overrides,
    profileManager,
    isAuthorizedAdminSender: () => true,
  });

  assert.equal(handled, true);
  assert.deepEqual(ctx.calls.registerNumber, {
    communityId,
    phoneNumber: '+5511999999999',
  });
  assert.match(ctx.sent[0][1].text, /NÚMERO DEDICADO REGISTRADO/u);
  assert.match(ctx.sent[0][1].text, /••••9999/u);
});

test('recusa cadastro do número dedicado por utilizador que não seja administrador', async () => {
  const ctx = createContext();
  let registered = false;
  const handled = await handleCommunityMessage(ctx.sock, {}, {
    jid: ownerJid,
    caption: '!comnumero ' + communityId + ' +5511999999999',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
  }, {
    ...ctx.overrides,
    profileManager: {
      async registerCommunityDedicatedNumber() {
        registered = true;
        return { ok: true };
      },
    },
    isAuthorizedAdminSender: () => false,
  });

  assert.equal(handled, true);
  assert.equal(registered, false);
  assert.match(ctx.sent[0][1].text, /ACESSO RESTRITO/u);
});

test('salva nome personalizado apenas pela identidade titular e notifica a instância', async () => {
  const ctx = createContext();
  const updates = [];
  const profileManager = {
    async updateCommunityBotNameForInstance(args) {
      updates.push(args);
      return {
        ok: true,
        subscription: {
          instanceId: 'community-identity-001',
          botIdentity: { displayName: 'Tico da Comunidade' },
        },
      };
    },
  };

  const handled = await handleCommunityMessage(ctx.sock, {}, {
    jid: ownerJid,
    caption: '!botnome Tico da Comunidade',
    senderJid: ownerJid,
    isPrivate: true,
    instanceId: 'community-identity-001',
    prefixes: ['!'],
  }, {
    ...ctx.overrides,
    profileManager,
    applyIdentityToCurrentInstance: async (instanceId, sock) => {
      assert.equal(instanceId, 'community-identity-001');
      assert.equal(typeof sock.sendMessage, 'function');
      return { sent: true };
    },
  });

  assert.equal(handled, true);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].instanceId, 'community-identity-001');
  assert.equal(updates[0].displayName, 'Tico da Comunidade');
  assert.deepEqual(updates[0].identity, { aliases: [ownerJid] });
  assert.match(ctx.sent[0][1].text, /NOME PERSONALIZADO SALVO/u);
  assert.match(ctx.sent[0][1].text, /O novo nome foi aplicado ao número dedicado/u);
});

test('salva foto anexada e notifica a instância sem tocar no socket principal', async () => {
  const ctx = createContext();
  const updates = [];
  const profileManager = {
    async getCommunityBotIdentityForInstance(args) {
      assert.equal(args.instanceId, 'community-identity-001');
      return { ok: true, subscription: { dedicatedNumber: '+5511999999999' } };
    },
    async updateCommunityBotPhotoForInstance(args) {
      updates.push(args);
      return { ok: true, subscription: { instanceId: 'community-identity-001' } };
    },
  };
  const message = { message: { imageMessage: { mimetype: 'image/jpeg' } } };

  const handled = await handleCommunityMessage(ctx.sock, message, {
    jid: ownerJid,
    caption: '!botfoto',
    senderJid: ownerJid,
    isPrivate: true,
    instanceId: 'community-identity-001',
    prefixes: ['!'],
  }, {
    ...ctx.overrides,
    profileManager,
    downloadImage: async source => {
      assert.equal(source.message.imageMessage.mimetype, 'image/jpeg');
      return Buffer.from('original');
    },
    normalizeImage: async buffer => Buffer.concat([buffer, Buffer.from('-normalized')]),
    notifyIdentityUpdated: async () => ({ sent: true }),
  });

  assert.equal(handled, true);
  assert.deepEqual(updates[0].imageBuffer, Buffer.from('original-normalized'));
  assert.match(ctx.sent[0][1].text, /FOTO PERSONALIZADA SALVA/u);
});

test('mostra a configuração do bot somente para o titular da assinatura', async () => {
  const ctx = createContext();
  const profileManager = {
    async getCommunityBotIdentityForInstance(args) {
      assert.equal(args.instanceId, 'community-identity-001');
      assert.deepEqual(args.identity, { aliases: [ownerJid] });
      return {
        ok: true,
        subscription: {
          dedicatedNumber: '+5511999999999',
          botIdentity: { displayName: 'Tico Comunidade', hasProfileImage: true },
        },
      };
    },
  };

  await handleCommunityMessage(ctx.sock, {}, {
    jid: ownerJid,
    caption: '!botconfig',
    senderJid: ownerJid,
    isPrivate: true,
    instanceId: 'community-identity-001',
    prefixes: ['!'],
  }, { ...ctx.overrides, profileManager });

  assert.match(ctx.sent[0][1].text, /Tico Comunidade/u);
  assert.match(ctx.sent[0][1].text, /Foto personalizada: \*Configurada\*/u);
});


test('personalização consulta apenas a assinatura da instância atual, mesmo havendo outros clientes', async () => {
  const otherOwner = '5511888888888@s.whatsapp.net';
  const ctx = createContext({
    subscriptions: [
      subscription({ whatsappCommunityName: 'Comunidade de outro cliente' }),
      subscription({
        communityId: 'COM-11223344',
        ownerJid: otherOwner,
        ownerAliases: [otherOwner],
        whatsappCommunityName: 'Comunidade desta instância',
      }),
    ],
  });
  let requestedInstanceId = null;

  await handleCommunityMessage(ctx.sock, {}, {
    jid: ownerJid,
    caption: '!botconfig',
    senderJid: ownerJid,
    isPrivate: true,
    instanceId: 'community-identity-002',
    prefixes: ['!'],
  }, {
    ...ctx.overrides,
    profileManager: {
      async getCommunityBotIdentityForInstance(args) {
        requestedInstanceId = args.instanceId;
        assert.deepEqual(args.identity, { aliases: [ownerJid] });
        return {
          ok: true,
          subscription: {
            whatsappCommunityName: 'Comunidade desta instância',
            dedicatedNumber: '+5511999999999',
            botIdentity: { displayName: 'Meu Tico' },
          },
        };
      },
    },
  });

  assert.equal(requestedInstanceId, 'community-identity-002');
  assert.equal(ctx.calls.list, 0);
  assert.match(ctx.sent[0][1].text, /Comunidade desta instância/u);
  assert.doesNotMatch(ctx.sent[0][1].text, /Comunidade de outro cliente/u);
});

test('não permite consultar personalização pela instância principal sem número dedicado', async () => {
  const ctx = createContext();
  await handleCommunityMessage(ctx.sock, {}, {
    jid: ownerJid,
    caption: '!botconfig',
    senderJid: ownerJid,
    isPrivate: true,
    prefixes: ['!'],
  }, {
    ...ctx.overrides,
    profileManager: {
      async getCommunityBotIdentityForInstance() {
        assert.fail('A consulta não deveria acessar nenhuma assinatura sem instanceId.');
      },
    },
  });

  assert.equal(ctx.calls.list, 0);
  assert.match(ctx.sent[0][1].text, /USE SEU NÚMERO DEDICADO/u);
  assert.match(ctx.sent[0][1].text, /Não é necessário informar código/u);
});


test('mostra a concessão vitalícia de Resenha Obscura 2 no painel do titular', async () => {
  const lifetimeOwner = '5565993354137@s.whatsapp.net';
  const sent = [];
  const handled = await handleCommunityMessage(
    { async sendMessage(...args) { sent.push(args); } },
    {},
    {
      jid: lifetimeOwner,
      caption: '!comunidade',
      senderJid: lifetimeOwner,
      isPrivate: true,
      prefixes: ['!'],
    },
    {
      resolveIdentityAliases: async () => [lifetimeOwner],
      groupManager: {
        async listOwnedCommunitySubscriptions() { return []; },
      },
    },
  );

  assert.equal(handled, true);
  assert.match(sent[0][1].text, /Ativa — vitalícia/u);
  assert.match(sent[0][1].text, /Resenha Obscura 2/u);
  assert.match(sent[0][1].text, /Não necessário — usa o número principal/u);
});

test('mostra os limites próprios da concessão vitalícia e dispensa linha dedicada', async () => {
  const lifetimeOwner = '5565993354137@s.whatsapp.net';
  const sent = [];
  await handleCommunityMessage(
    { async sendMessage(...args) { sent.push(args); } },
    {},
    {
      jid: lifetimeOwner,
      caption: '!comlimites',
      senderJid: lifetimeOwner,
      isPrivate: true,
      prefixes: ['!'],
    },
    { resolveIdentityAliases: async () => [lifetimeOwner] },
  );

  assert.match(sent[0][1].text, /gratuita e vitalícia/u);
  assert.match(sent[0][1].text, /Não exige assinatura, renovação ou número dedicado/u);
});


test('lista o grupo vitalício sem consultar assinatura ou conexão secundária', async () => {
  const lifetimeOwner = '5565993354137@s.whatsapp.net';
  const sent = [];
  const handled = await handleCommunityMessage(
    { async sendMessage(...args) { sent.push(args); } },
    {},
    {
      jid: lifetimeOwner,
      caption: '!comgrupos COM-FFFF0002',
      senderJid: lifetimeOwner,
      isPrivate: true,
      prefixes: ['!'],
    },
    {
      resolveIdentityAliases: async () => [lifetimeOwner],
      groupManager: { async listOwnedCommunitySubscriptions() { return []; } },
    },
  );

  assert.equal(handled, true);
  assert.match(sent[0][1].text, /Resenha Obscura 2/u);
  assert.match(sent[0][1].text, /Concessão vitalícia/u);
  assert.match(sent[0][1].text, /Não é necessário vincular outro grupo/u);
});

test('não exige número dedicado para a concessão vitalícia', async () => {
  const lifetimeOwner = '5565993354137@s.whatsapp.net';
  const sent = [];
  const handled = await handleCommunityMessage(
    { async sendMessage(...args) { sent.push(args); } },
    {},
    {
      jid: lifetimeOwner,
      caption: '!comnumero COM-FFFF0002',
      senderJid: lifetimeOwner,
      isPrivate: true,
      prefixes: ['!'],
    },
    {
      resolveIdentityAliases: async () => [lifetimeOwner],
      isAuthorizedAdminSender: () => true,
    },
  );

  assert.equal(handled, true);
  assert.match(sent[0][1].text, /NÚMERO DEDICADO DISPENSADO/u);
  assert.match(sent[0][1].text, /número principal/u);
});

test('não altera a identidade global do número principal ao pedir personalização por concessão de grupo', async () => {
  const lifetimeOwner = '5565993354137@s.whatsapp.net';
  const sent = [];
  const handled = await handleCommunityMessage(
    { async sendMessage(...args) { sent.push(args); } },
    {},
    {
      jid: lifetimeOwner,
      caption: '!botconfig',
      senderJid: lifetimeOwner,
      isPrivate: true,
      prefixes: ['!'],
      instanceId: null,
    },
    { resolveIdentityAliases: async () => [lifetimeOwner] },
  );

  assert.equal(handled, true);
  assert.match(sent[0][1].text, /afetariam todos os grupos/u);
});
