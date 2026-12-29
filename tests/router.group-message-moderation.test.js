'use strict';
require('./helpers/group-moderation-store').install();

const test = require('node:test');
require('./helpers/grupo-com-assinatura')();
const assert = require('node:assert/strict');
const GrupoConfig = require('../src/models/GrupoConfig');
const Usuario = require('../src/models/Usuario');
const grupoHandler = require('../src/handlers/grupo');
const { invalidateGroupMetadataCached } = require('../src/handlers/grupo/helpers');
const router = require('../src/router');
const { groupStatusWatch } = require('../src/services/tico-security/group-status-watch');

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
let statusDeleteOptions;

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
    async sendMessage(_jid, payload, options) {
      if (payload?.delete) {
        moderationOrder.push('delete');
        statusDeleteOptions.push(options);
      }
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

test.beforeEach(async () => {
  currentConfig = { botAtivo: false, antiLink: true, linksPermitidos: [] };
  sentMessages = [];
  participantRemovals = [];
  moderationOrder = [];
  statusDeleteOptions = [];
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
    antiLink: false,
    antiLinkGp: true,
    antiLinkGpMode: 'ban',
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
    typeof payload?.text === 'string' && payload.text.includes('Anti-Link (pagamento)')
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

  const auditEvents = [];
  const auditContext = {
    incidenteId: 'incidente-router-principal',
    correlacaoId: 'correlacao-router-principal',
    mensagemId: msg.key.id,
    grupoJid: group,
    origemSocket: 'tico-principal',
    tiposMensagem: ['extendedTextMessage', 'messageContextInfo'],
  };

  try {
    await router.handleMessage(makeSocket(), msg, {
      antiLinkAudit: { registrarEtapaAntiLink: event => auditEvents.push(event) },
      auditContext,
    });
  } finally {
    if (previousEnv === undefined) delete process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS;
    else process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS = previousEnv;
    console.info = previousInfo;
  }

  const output = logs.join('\n');
  assert.match(output, /router_received_payment/);
  assert.match(output, /messageCountable":true/);
  assert.match(output, /received_by_anti_link/);
  assert.ok(auditEvents.some(event =>
    event.etapa === 'extracao' && event.contexto?.origemSocket === 'tico-principal'
  ));
  assert.ok(auditEvents.some(event =>
    event.etapa === 'identidade' && event.identidade?.estado === 'validada'
  ));
  assert.doesNotMatch(output, /RouterSecretInvite123456|chat.whatsapp.com|5511999999999/);
});

test('Sentinela bane por identidade PN/LID validada quando o Tico principal não consegue apagar o pagamento', async () => {
  const { proto } = require('@whiskeysockets/baileys');
  const lid = '123456789012345@lid';
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'adv_del',
    antiLinkGp: false,
    linksPermitidos: [],
  };
  router.invalidateGrupoConfigCache(group);
  invalidateGroupMetadataCached(group);

  const extendedText = proto.Message.ExtendedTextMessage.fromObject({
    text: 'Payment message · Amount unavailable',
    paymentLinkMetadata: {
      provider: {
        paramsJson: JSON.stringify({
          url: 'https://site-malicioso.example/pagar',
        }),
      },
    },
  });
  const msg = makeMessage('');
  msg.key.id = 'sentinela-payment-delete-failure-' + require('node:crypto').randomUUID();
  msg.key.participant = lid;
  msg.key.participantPn = member;
  msg.key.senderPn = member;
  msg.key.senderLid = lid;
  msg.key.participantLid = lid;
  msg.message = { extendedTextMessage: extendedText };

  const sock = makeSocket([
    { id: lid, pn: member, admin: null, notify: 'Membro' },
  ]);
  sock.user = { id: 'bot@s.whatsapp.net' };
  const originalSendMessage = sock.sendMessage.bind(sock);
  const originalGroupParticipantsUpdate = sock.groupParticipantsUpdate.bind(sock);
  const originalSlowMode = grupoHandler.verificarSlowMode;
  grupoHandler.verificarSlowMode = async () => true;

  sock.sendMessage = async (jid, payload, options) => {
    if (payload?.delete) {
      moderationOrder.push('delete');
      throw new Error('a mensagem recebida pela Sentinela não está disponível no socket principal');
    }
    return originalSendMessage(jid, payload, options);
  };
  sock.groupParticipantsUpdate = async (jid, participants, action) => {
    if (action === 'remove') moderationOrder.push('remove');
    participantRemovals.push({ jid, participants, action });
    return [{ jid: member, status: 200 }];
  };

  const auditEvents = [];
  const auditContext = {
    incidenteId: 'incidente-router-sentinela',
    correlacaoId: 'correlacao-router-sentinela',
    mensagemId: msg.key.id,
    grupoJid: group,
    origemSocket: 'sentinela',
    tiposMensagem: ['extendedTextMessage', 'messageContextInfo'],
  };

  try {
    const result = await router.processObservedMessageForFilters(sock, msg, {
      antiLinkAudit: { registrarEtapaAntiLink: event => auditEvents.push(event) },
      auditContext,
    });

    assert.ok(auditEvents.some(event =>
      event.etapa === 'extracao' && event.contexto?.origemSocket === 'sentinela'
    ));
    assert.ok(auditEvents.some(event =>
      event.etapa === 'identidade' && event.identidade?.tipoRemetente === 'lid'
    ));
    assert.equal(result.handled, true);
    assert.equal(result.mode, 'ban');
    assert.equal(result.result.banFallbackAttempted, false);
    assert.equal(result.result.removed, true);
    assert.equal(result.result.deleted, false);
    assert.deepEqual(moderationOrder, ['remove', 'delete']);
    assert.equal(participantRemovals.length, 1);
    assert.deepEqual(participantRemovals[0].participants, [lid]);
    assert.ok(sentMessages.some(payload =>
      typeof payload?.text === 'string' &&
      /foi removido/.test(payload.text) &&
      /não consegui apagar/.test(payload.text)
    ));
  } finally {
    grupoHandler.verificarSlowMode = originalSlowMode;
  }
});

test('evento principal seguido da Sentinela deduplica a mensagem sem perder o banimento de contingência', async () => {
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'adv_del',
    antiLinkGp: false,
    linksPermitidos: [],
    antiFloodAtivo: false,
    slowModeAtivo: false,
    atividadeSemanalAtiva: false,
  };
  router.invalidateGrupoConfigCache(group);
  invalidateGroupMetadataCached(group);

  const msg = makeMessage('https://site-malicioso.example/oferta');
  msg.key.id = 'sentinela-after-main-' + require('node:crypto').randomUUID();

  const sock = makeSocket();
  const originalSendMessage = sock.sendMessage.bind(sock);
  const originalSlowMode = grupoHandler.verificarSlowMode;
  grupoHandler.verificarSlowMode = async () => true;
  sock.sendMessage = async (jid, payload, options) => {
    if (payload?.delete) {
      moderationOrder.push('delete');
      throw new Error('falha de exclusão');
    }
    return originalSendMessage(jid, payload, options);
  };

  try {
    await router.handleMessage(sock, msg);
    sock.user = { id: 'bot@s.whatsapp.net' };
    await router.processObservedMessageForFilters(sock, msg);

    assert.deepEqual(moderationOrder, ['delete', 'remove']);
    assert.equal(participantRemovals.filter(entry => entry.action === 'remove').length, 1);
    assert.equal(sentMessages.filter(payload =>
      typeof payload?.text === 'string' && /foi removido/.test(payload.text)
    ).length, 1);
  } finally {
    grupoHandler.verificarSlowMode = originalSlowMode;
  }
});


test('Sentinela forwards non-countable payment metadata to Anti-Link', async () => {
  currentConfig = {
    botAtivo: false,
    antiLink: true,
    antiLinkMode: 'adv_del',
    antiLinkGp: false,
    linksPermitidos: [],
    antiFloodAtivo: false,
    slowModeAtivo: false,
    atividadeSemanalAtiva: false,
  };
  router.invalidateGrupoConfigCache(group);
  invalidateGroupMetadataCached(group);

  const msg = makeMessage('');
  msg.key.id = 'sentinela-non-countable-payment-' + require('node:crypto').randomUUID();
  msg.message = {
    paymentLinkMetadata: {
      provider: {
        paramsJson: JSON.stringify({
          url: 'https://site-malicioso.example/pagar',
        }),
      },
    },
  };

  const { isCountableMessageContent } = require('../src/utils/message-content');
  assert.equal(isCountableMessageContent(msg.message), false);

  const sock = makeSocket();
  sock.user = { id: 'bot@s.whatsapp.net' };
  const originalSendMessage = sock.sendMessage.bind(sock);
  sock.sendMessage = async (jid, payload, options) => {
    if (payload?.delete) {
      moderationOrder.push('delete');
      throw new Error('mensagem observada apenas pela Sentinela');
    }
    return originalSendMessage(jid, payload, options);
  };

  const result = await router.processObservedMessageForFilters(sock, msg);

  assert.equal(result.handled, true);
  assert.equal(result.mode, 'ban');
  assert.equal(result.result.banFallbackAttempted, false);
  assert.equal(result.result.removed, true);
  assert.equal(result.result.deleted, false);
  assert.deepEqual(moderationOrder, ['remove', 'delete']);
  assert.equal(participantRemovals.length, 1);
  assert.deepEqual(participantRemovals[0].participants, [member]);
  assert.ok(sentMessages.some(payload =>
    typeof payload?.text === 'string' &&
    /foi removido/.test(payload.text) &&
    /n?o consegui apagar/.test(payload.text)
  ));
});


test('Status recebido pelo principal e pela Sentinela reserva uma única moderação e uma única consequência', async () => {
  currentConfig = {
    botAtivo: false,
    antiLink: false,
    antiLinkGp: false,
    antiStatusGrupoAtivo: true,
    antiStatusGrupoMode: 'adv_del',
  };
  router.invalidateGrupoConfigCache(group);

  const sock = makeSocket();
  sock.user = { id: 'tico-admin@s.whatsapp.net' };
  const statusMessage = () => ({
    key: {
      remoteJid: group,
      participant: member,
      id: 'group-status-cross-socket-once-20261226',
      fromMe: false,
    },
    statusKind: 'group',
    isGroupStatus: true,
    message: {
      groupStatusMessageV2: {
        message: {
          extendedTextMessage: { text: 'Publicação de Status de teste' },
        },
      },
    },
  });

  await Promise.all([
    router.handleMessage(sock, statusMessage()),
    router.processObservedMessageForFilters(sock, statusMessage()),
  ]);

  assert.equal(
    sentMessages.filter(payload => payload?.delete).length,
    1,
    'o Status deve ser apagado uma única vez',
  );
  assert.deepEqual(statusDeleteOptions, [{ groupStatus: true }],
    'a exclusão deve usar o protocolo específico de Status de grupo');
  assert.equal(
    sentMessages.filter(payload => typeof payload?.text === 'string').length,
    1,
    'a advertência deve ser enviada uma única vez',
  );
  assert.equal(participantRemovals.length, 0,
    'adv_del não pode remover o participante');
  assert.equal(moderationOrder.filter(action => action === 'delete').length, 1);
});


test('Status duplicado no modo ban remove o autor e apaga a publicação uma única vez', async () => {
  currentConfig = {
    botAtivo: false,
    antiLink: false,
    antiLinkGp: false,
    antiStatusGrupoAtivo: true,
    antiStatusGrupoMode: 'ban',
  };
  router.invalidateGrupoConfigCache(group);

  const sock = makeSocket();
  sock.user = { id: 'tico-admin@s.whatsapp.net' };
  const createStatus = () => ({
    key: {
      remoteJid: group,
      participant: member,
      id: 'group-status-ban-once-20261226',
      fromMe: false,
    },
    statusKind: 'group',
    isGroupStatus: true,
    message: {
      groupStatusMessageV2: {
        message: { imageMessage: { caption: 'publicação de teste' } },
      },
    },
  });

  await Promise.all([
    router.handleMessage(sock, createStatus()),
    router.processObservedMessageForFilters(sock, createStatus()),
  ]);

  assert.equal(participantRemovals.length, 1, 'o autor deve ser removido uma única vez');
  assert.equal(participantRemovals[0].action, 'remove');
  assert.equal(sentMessages.filter(payload => payload?.delete).length, 1,
    'o Status deve ser apagado uma única vez');
  assert.deepEqual(statusDeleteOptions, [{ groupStatus: true }]);
  assert.equal(sentMessages.filter(payload => typeof payload?.text === 'string').length, 1,
    'o Tico deve anunciar a consequência uma única vez');
});


test('Status duplicado no modo adv gera somente uma advertência, sem apagar nem banir', async () => {
  currentConfig = {
    botAtivo: false,
    antiLink: false,
    antiLinkGp: false,
    antiStatusGrupoAtivo: true,
    antiStatusGrupoMode: 'adv',
  };
  router.invalidateGrupoConfigCache(group);

  const sock = makeSocket();
  sock.user = { id: 'tico-admin@s.whatsapp.net' };
  const createStatus = () => ({
    key: {
      remoteJid: group,
      participant: member,
      id: 'group-status-adv-once-20261226',
      fromMe: false,
    },
    statusKind: 'group',
    isGroupStatus: true,
    message: {
      groupStatusMessageV2: {
        message: { extendedTextMessage: { text: 'Status que gera advertência' } },
      },
    },
  });

  await Promise.all([
    router.handleMessage(sock, createStatus()),
    router.processObservedMessageForFilters(sock, createStatus()),
  ]);

  assert.equal(sentMessages.filter(payload => payload?.delete).length, 0);
  assert.equal(participantRemovals.length, 0);
  assert.equal(
    sentMessages.filter(payload => typeof payload?.text === 'string').length,
    1,
    'a advertência deve ser emitida uma única vez',
  );
});

test('consulta os Status recentes quando a Sentinela informa uma mensagem não recebida pelo socket admin', async () => {
  groupStatusWatch.dispose();
  currentConfig = {
    botAtivo: false,
    antiLink: false,
    antiLinkGp: false,
    antiStatusGrupoAtivo: true,
    antiStatusGrupoMode: 'adv_del',
  };
  router.invalidateGrupoConfigCache(group);

  const sock = makeSocket();
  sock.user = { id: 'tico-admin@s.whatsapp.net' };
  const now = Math.floor(Date.now() / 1000);
  const statusMessage = {
    key: {
      remoteJid: group,
      participant: member,
      id: 'status-recovered-by-invisible-trigger',
      fromMe: false,
    },
    statusKind: 'group',
    messageTimestamp: now,
    message: {
      groupStatusMessageV2: {
        message: { extendedTextMessage: { text: 'Status recuperado pela consulta local' } },
      },
    },
  };
  groupStatusWatch.recordPrimaryMessage(statusMessage);

  const invisibleTrigger = {
    key: {
      remoteJid: group,
      participant: member,
      id: 'sentinela-only-trigger-router',
      fromMe: false,
    },
    messageTimestamp: now,
    message: { conversation: 'mensagem observada apenas pela Sentinela' },
  };

  const result = await router.consultRecentGroupStatusesForInvisibleMessage(sock, invisibleTrigger);
  assert.deepEqual(result, { consulted: 1, processed: 1 });
  assert.equal(sentMessages.filter(payload => payload?.delete).length, 1);
  assert.deepEqual(statusDeleteOptions, [{ groupStatus: true }]);
  assert.equal(sentMessages.filter(payload => typeof payload?.text === 'string').length, 1);

  await router.consultRecentGroupStatusesForInvisibleMessage(sock, invisibleTrigger);
  assert.equal(sentMessages.filter(payload => payload?.delete).length, 1,
    'a consulta repetida não pode repetir a exclusão');
  assert.equal(sentMessages.filter(payload => typeof payload?.text === 'string').length, 1,
    'a consulta repetida não pode repetir a advertência');

  groupStatusWatch.dispose();
});

test('bloqueio de comando nao precede a moderacao Anti-Link', async () => {
  const governance = require('../src/services/tico-group-governance');
  currentConfig={botAtivo:true,antiLink:true,antiLinkMode:'ban',antiLinkGp:false,linksPermitidos:[]};
  router.invalidateGrupoConfigCache(group);
  await governance.configure(group,member,{action:'block',command:'ping'},[member]);
  const id=(await governance.read(group)).blocks.find(b=>b.command==='ping').id;
  try {
    const msg=makeMessage('/ping https://example.invalid/link');
    msg.key.id='block-command-with-link';
    await router.handleMessage(makeSocket(),msg);
    assert.equal(participantRemovals.length,1);
    assert.ok(moderationOrder.includes('delete'));
    assert.ok(!sentMessages.some(p=>p.text?.includes('Este comando está bloqueado')));
  } finally { await governance.configure(group,member,{action:'unblock',id}); }
});

test('timer de mute revalida revogacao e cargo administrativo antes de remover', async () => {
  const governance = require('../src/services/tico-group-governance');
  currentConfig={botAtivo:true,antiLink:false,antiLinkGp:false};
  router.invalidateGrupoConfigCache(group);
  const participants=[{id:member,admin:null,notify:'Membro'}];
  const sock=makeSocket(participants);
  const origTimeout=global.setTimeout;
  let due;
  global.setTimeout=(fn,ms,...args)=>{
    if(ms===20000){due=()=>fn(...args); return {testTimer:true};}
    return origTimeout(fn,ms,...args);
  };
  try {
    await governance.restrict(group,[member]);
    const first=makeMessage('mensagem de teste'); first.key.id='mute-timer-test-1';
    await router.handleMessage(sock,first);
    assert.equal(typeof due,'function');
    await governance.revoke(group,[member]);
    await due();
    assert.equal(participantRemovals.length,0);
    await governance.restrict(group,[member]); due=null;
    const second=makeMessage('outra mensagem de teste'); second.key.id='mute-timer-test-2';
    await router.handleMessage(sock,second);
    assert.equal(typeof due,'function');
    participants[0].admin='admin';
    await due();
    assert.equal(participantRemovals.length,0);
    assert.equal(await governance.has(group,[member]),true,'nao revoga restricao de identidade sem autorizacao');
  } finally {
    global.setTimeout=origTimeout;
    await governance.revoke(group,[member]);
    for (const key of global._muteTimers?.keys() || []) if(key.startsWith('mute:'+group+':')) global._muteTimers.delete(key);
  }
});
