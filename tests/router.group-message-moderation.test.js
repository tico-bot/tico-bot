'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../src/models/GrupoConfig');
const Usuario = require('../src/models/Usuario');
const grupoHandler = require('../src/handlers/grupo');
const { invalidateGroupMetadataCached } = require('../src/handlers/grupo/helpers');
const router = require('../src/router');

const group = '120363000000000000@g.us';
const member = '5511999999999@s.whatsapp.net';
const originals = {
  findOne: GrupoConfig.findOne,
  usuarioFindOne: Usuario.findOne,
  isAdmin: grupoHandler.isAdmin,
};

let currentConfig;
let sentMessages;
let participantRemovals;
let moderationOrder;

function makeMessage(text) {
  return {
    key: { remoteJid: group, participant: member },
    pushName: 'Membro',
    message: { conversation: text },
  };
}

function makeSocket(groupParticipants = [{ id: member, admin: null, notify: 'Membro' }]) {
  return {
    getName(jid) { return jid === member ? 'Membro' : null; },
    async groupMetadata() {
      return { participants: groupParticipants };
    },
    async sendMessage(_jid, payload) {
      if (payload?.delete) moderationOrder.push('delete');
      sentMessages.push(payload);
      return {};
    },
    async groupParticipantsUpdate(jid, participants, action) {
      if (action === 'remove') moderationOrder.push('remove');
      participantRemovals.push({ jid, participants, action });
      return participants.map(participant => ({ jid: participant, status: 200 }));
    },
  };
}

test.beforeEach(() => {
  currentConfig = { botAtivo: false, antiLink: true, linksPermitidos: [] };
  sentMessages = [];
  participantRemovals = [];
  moderationOrder = [];
  GrupoConfig.findOne = () => ({
    select() { return this; },
    lean: async () => currentConfig,
  });
  Usuario.findOne = () => ({
    select() { return this; },
    lean: async () => null,
  });
  grupoHandler.isAdmin = async () => false;
  router.invalidateGrupoConfigCache(group);
  invalidateGroupMetadataCached(group);
});

test.after(() => {
  GrupoConfig.findOne = originals.findOne;
  Usuario.findOne = originals.usuarioFindOne;
  grupoHandler.isAdmin = originals.isAdmin;
  router.invalidateGrupoConfigCache(group);
  invalidateGroupMetadataCached(group);
});

test('com /bot off, advertência do Anti-Link não interrompe o Anti-Vídeo e as ações são combinadas', async () => {
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'adv',
    antiLinkGp: false,
    antiVideoAtivo: true,
    antiVideoMode: 'del',
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);

  const msg = makeMessage('');
  msg.message = {
    videoMessage: {
      caption: 'Vídeo: https://site-malicioso.example/oferta',
    },
  };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, ['delete']);
  assert.equal(sentMessages.length, 2, 'deve haver uma exclusão e uma única advertência');
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.match(sentMessages[1].text, /Anti-Link/);
  assert.match(sentMessages[1].text, /Anti-Vídeo/);
  assert.equal(participantRemovals.length, 0);
});

test('com /bot off, banimento de um filtro prevalece e as consequências não se repetem', async () => {
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'adv',
    antiLinkGp: false,
    antiVideoAtivo: true,
    antiVideoMode: 'ban',
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);

  const msg = makeMessage('');
  msg.message = {
    videoMessage: {
      caption: 'Vídeo: https://site-malicioso.example/oferta',
    },
  };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, ['remove', 'delete']);
  assert.equal(participantRemovals.length, 1);
  assert.equal(sentMessages.length, 2, 'deve haver apenas uma exclusão e uma mensagem de resultado');
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.match(sentMessages[1].text, /Anti-Link/);
  assert.match(sentMessages[1].text, /Anti-Vídeo/);
  assert.match(sentMessages[1].text, /removido/);
});

test('convite de outro grupo e link externo comum combinam Anti-Link de Grupos e Anti-Link', async () => {
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'del',
    antiLinkGp: true,
    antiLinkGpMode: 'adv',
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);

  const msg = makeMessage(
    'Novo grupo: https://chat.whatsapp.com/Convite123456 e site: https://site-malicioso.example/oferta',
  );

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, ['delete']);
  assert.equal(sentMessages.length, 2, 'deve apagar uma vez e enviar uma advertência combinada');
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.match(sentMessages[1].text, /Anti-Link de Grupos/);
  assert.match(sentMessages[1].text, /Anti-Link/);
  assert.equal(participantRemovals.length, 0);
});


test('com o bot ativo, o fluxo normal também combina Anti-Link e filtros de conteúdo', async () => {
  currentConfig = {
    botAtivo: true,
    antiLink: true,
    antiLinkMode: 'adv',
    antiLinkGp: false,
    antiVideoAtivo: true,
    antiVideoMode: 'del',
    antiFloodAtivo: false,
    slowModeAtivo: false,
    atividadeSemanalAtiva: false,
    xpAtivo: false,
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);

  const msg = makeMessage('');
  msg.message = {
    videoMessage: {
      caption: 'Vídeo: https://site-malicioso.example/oferta',
    },
  };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, ['delete']);
  assert.equal(sentMessages.length, 2);
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.match(sentMessages[1].text, /Anti-Link/);
  assert.match(sentMessages[1].text, /Anti-Vídeo/);
});


test('Anti-Link de Grupos bloqueia convites dentro dos metadados protobuf de pagamento', async () => {
  const { proto } = require('@whiskeysockets/baileys');
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'del',
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);

  const extendedText = proto.Message.ExtendedTextMessage.fromObject({
    text: 'Payment message · Amount unavailable',
    paymentLinkMetadata: {
      provider: {
        paramsJson: JSON.stringify({
          url: 'https://chat.whatsapp.com/PaymentGroup123456',
          merchant_url: 'https://whatsapp.com/channel/PaymentChannel123456',
        }),
      },
    },
    paymentExtendedMetadata: {
      messageParamsJson: JSON.stringify({
        redirectUrl: 'https://chat.whatsapp.com/PaymentRedirect123456',
      }),
    },
  });
  const encoded = proto.Message.ExtendedTextMessage.encode(extendedText).finish();
  const decoded = proto.Message.ExtendedTextMessage.decode(encoded);

  const msg = makeMessage('');
  msg.key.id = 'payment-link-metadata-router-test-' + require('node:crypto').randomUUID();
  msg.message = { extendedTextMessage: decoded };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, ['remove', 'delete']);
  const removals = participantRemovals.filter(entry => entry.action === 'remove');
  assert.equal(removals.length, 1);
  assert.deepEqual(removals[0].participants, [member]);
  const moderationMessages = sentMessages.filter(payload =>
    typeof payload?.text === 'string' && payload.text.includes('Anti-Link de Grupos')
  );
  assert.equal(moderationMessages.length, 1);
  assert.match(moderationMessages[0].text, /removido/);
});


test('Anti-Link valida mensagem de pagamento quando o remetente chega como LID e a metadata confirma o PN', async () => {
  const { proto } = require('@whiskeysockets/baileys');
  const lid = '123456789012345@lid';
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'del',
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);
  invalidateGroupMetadataCached(group);

  const extendedText = proto.Message.ExtendedTextMessage.fromObject({
    text: 'Payment message · Amount unavailable',
    paymentLinkMetadata: {
      provider: {
        paramsJson: JSON.stringify({
          url: 'https://chat.whatsapp.com/LidPaymentInvite123456',
        }),
      },
    },
  });
  const msg = makeMessage('');
  msg.key.id = 'payment-lid-router-test-' + require('node:crypto').randomUUID();
  msg.key.participant = lid;
  msg.key.participantPn = member;
  msg.key.participantLid = lid;
  msg.message = { extendedTextMessage: extendedText };

  await router.handleMessage(makeSocket([
    { id: member, admin: null, notify: 'Membro' },
  ]), msg);

  assert.deepEqual(moderationOrder, ['remove', 'delete']);
  const removals = participantRemovals.filter(entry => entry.action === 'remove');
  assert.equal(removals.length, 1);
  assert.deepEqual(removals[0].participants, [member]);
  assert.ok(sentMessages.some(payload =>
    typeof payload?.text === 'string' && payload.text.includes('Anti-Link de Grupos')
  ));
});

test('Anti-Link não pune quando os aliases PN/LID da mensagem apontam para participantes diferentes', async () => {
  const { proto } = require('@whiskeysockets/baileys');
  const lid = '123456789012345@lid';
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'del',
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);
  invalidateGroupMetadataCached(group);

  const extendedText = proto.Message.ExtendedTextMessage.fromObject({
    text: 'Payment message · Amount unavailable',
    paymentLinkMetadata: {
      provider: {
        paramsJson: JSON.stringify({
          url: 'https://chat.whatsapp.com/AmbiguousPaymentInvite123456',
        }),
      },
    },
  });
  const msg = makeMessage('');
  msg.key.id = 'payment-lid-ambiguous-router-test-' + require('node:crypto').randomUUID();
  msg.key.participant = lid;
  msg.key.participantPn = member;
  msg.key.participantLid = lid;
  msg.message = { extendedTextMessage: extendedText };

  await router.handleMessage(makeSocket([
    { id: lid, admin: null, notify: 'Participante LID' },
    { id: member, admin: null, notify: 'Participante PN' },
  ]), msg);

  assert.deepEqual(moderationOrder, []);
  assert.equal(participantRemovals.filter(entry => entry.action === 'remove').length, 0);
  assert.equal(sentMessages.some(payload => payload?.delete), false);
});


test('roteador regista a chegada de pagamentos antes da classificação e não expõe conteúdo', async () => {
  const { proto } = require('@whiskeysockets/baileys');
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'del',
    antiLinkGp: false,
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);
  invalidateGroupMetadataCached(group);

  const payment = proto.Message.ExtendedTextMessage.fromObject({
    text: 'Payment message · Amount unavailable',
    paymentLinkMetadata: {
      provider: {
        paramsJson: JSON.stringify({
          url: 'https://chat.whatsapp.com/RouterSecretInvite123456',
        }),
      },
    },
  });
  const msg = makeMessage('');
  msg.key.id = 'payment-router-diagnostic-' + require('node:crypto').randomUUID();
  msg.message = { extendedTextMessage: payment };

  const previousEnv = process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS;
  const previousInfo = console.info;
  const logs = [];
  process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS = 'true';
  console.info = (...args) => logs.push(args.join(' '));

  try {
    await router.handleMessage(makeSocket(), msg);
  } finally {
    if (previousEnv === undefined) delete process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS;
    else process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS = previousEnv;
    console.info = previousInfo;
  }

  const output = logs.join('\n');
  assert.match(output, /router_received_payment/);
  assert.match(output, /messageCountable":true/);
  assert.match(output, /received_by_anti_link/);
  assert.doesNotMatch(output, /RouterSecretInvite123456|chat.whatsapp.com|5511999999999/);
});
