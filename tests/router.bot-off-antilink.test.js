'use strict';
require('./helpers/group-moderation-store').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../src/models/GrupoConfig');
const Usuario = require('../src/models/Usuario');
const grupoHandler = require('../src/handlers/grupo');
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
let configLookups;

function makeMessage(text) {
  return {
    key: { remoteJid: group, participant: member },
    pushName: 'Membro',
    message: { conversation: text },
  };
}

function makeSocket() {
  return {
    getName(jid) { return jid === member ? 'Membro' : null; },
    async groupMetadata() {
      return { participants: [{ id: member, admin: null, notify: 'Membro' }] };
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

test.beforeEach(async () => {
  currentConfig = { botAtivo: false, antiLink: true, linksPermitidos: [] };
  sentMessages = [];
  participantRemovals = [];
  moderationOrder = [];
  configLookups = 0;
  GrupoConfig.findOne = () => ({
    select() { return this; },
    lean: async () => {
      configLookups += 1;
      return currentConfig;
    },
  });
  Usuario.findOne = () => ({
    select() { return this; },
    lean: async () => null,
  });
  grupoHandler.isAdmin = async () => false;
  router.invalidateGrupoConfigCache(group);
});

test.after(() => {
  GrupoConfig.findOne = originals.findOne;
  Usuario.findOne = originals.usuarioFindOne;
  grupoHandler.isAdmin = originals.isAdmin;
  router.invalidateGrupoConfigCache(group);
});

test('Anti-Link continua removendo links não autorizados quando /bot off está ativo', async () => {
  const msg = makeMessage('Confiram isto: https://site-malicioso.example.com/oferta');

  await router.handleMessage(makeSocket(), msg);

  assert.ok(configLookups >= 1, 'deve consultar a configuração do grupo');
  assert.equal(sentMessages.length, 2, 'deve apagar a mensagem e avisar o grupo');
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.match(sentMessages[1].text, /removida pelo Anti-Link/);
});

test('Anti-Link permite vídeos, perfis, fotos e links curtos normais do TikTok', async () => {
  const linksTikTok = [
    'https://www.tiktok.com/@criador/video/123456',
    'https://www.tiktok.com/@criador/photo/123456',
    'https://vm.tiktok.com/ZM123456/',
    'https://vt.tiktok.com/ZS123456/',
  ];

  for (const link of linksTikTok) {
    router.invalidateGrupoConfigCache(group);
    sentMessages = [];
    await router.handleMessage(makeSocket(), makeMessage('Link do TikTok: ' + link));
    assert.deepEqual(sentMessages, [], 'deve permitir ' + link);
  }
});

test('Anti-Link bloqueia TikTok Shop por domínio ou caminho de produto', async () => {
  const linksShop = [
    'https://shop.tiktok.com/view/product/123456',
    'https://www.tiktok.com/view/product/123456',
    'https://www.tiktok.com/shop',
  ];

  for (const link of linksShop) {
    router.invalidateGrupoConfigCache(group);
    sentMessages = [];
    const msg = makeMessage('Confira este produto: ' + link);
    await router.handleMessage(makeSocket(), msg);
    assert.equal(sentMessages.length, 2, 'deve bloquear ' + link);
    assert.deepEqual(sentMessages[0].delete, msg.key);
  }
});

test('Anti-Link bloqueia links de convite e recompensas para entrar no TikTok', async () => {
  const linksConvite = [
    'https://t.tiktok.com/activity/referral/share?template=referral',
    'https://www.tiktok.com/invite/friend?invite_code=ABC123',
    'https://www.tiktok.com/tiktok-rewards/invite',
  ];

  for (const link of linksConvite) {
    router.invalidateGrupoConfigCache(group);
    sentMessages = [];
    const msg = makeMessage('Entre no TikTok pelo meu convite: ' + link);
    await router.handleMessage(makeSocket(), msg);
    assert.equal(sentMessages.length, 2, 'deve bloquear ' + link);
    assert.deepEqual(sentMessages[0].delete, msg.key);
  }
});

test('Anti-Link permite links pessoais do NGL para perguntas anónimas', async () => {
  const linksNgl = [
    'https://ngl.link/usuario',
    'ngl.link/usuario',
    'https://www.ngl.link/usuario?utm_source=instagram',
  ];

  for (const link of linksNgl) {
    router.invalidateGrupoConfigCache(group);
    sentMessages = [];
    await router.handleMessage(makeSocket(), makeMessage('Meu NGL: ' + link));
    assert.deepEqual(sentMessages, [], 'deve permitir ' + link);
  }
});

test('Anti-Link continua bloqueando domínios que apenas imitam o NGL', async () => {
  const msg = makeMessage('Acesse: https://ngl.link.site-falso.example/usuario');

  await router.handleMessage(makeSocket(), msg);

  assert.equal(sentMessages.length, 2, 'deve apagar a mensagem e avisar o grupo');
  assert.deepEqual(sentMessages[0].delete, msg.key);
});

test('Anti-Link não libera outro domínio só porque a mensagem também contém um link NGL', async () => {
  const msg = makeMessage('Meu NGL: https://ngl.link/usuario e outro site: https://site-malicioso.example/oferta');

  await router.handleMessage(makeSocket(), msg);

  assert.equal(sentMessages.length, 2, 'deve apagar a mensagem e avisar o grupo');
  assert.deepEqual(sentMessages[0].delete, msg.key);
});

test('Anti-Link permite publicações, Reels, Stories e perfis normais do Instagram', async () => {
  const linksInstagram = [
    'https://www.instagram.com/p/ABC123/',
    'https://www.instagram.com/reel/ABC123/',
    'https://www.instagram.com/stories/criador/123456/',
    'https://m.instagram.com/criador/',
  ];

  for (const link of linksInstagram) {
    router.invalidateGrupoConfigCache(group);
    sentMessages = [];
    await router.handleMessage(makeSocket(), makeMessage('Link do Instagram: ' + link));
    assert.deepEqual(sentMessages, [], 'deve permitir ' + link);
  }
});

test('Anti-Link bloqueia Instagram Shop e páginas de produtos', async () => {
  const linksShop = [
    'https://shop.instagram.com/product/123456',
    'https://www.instagram.com/shop/',
    'https://www.instagram.com/shopping/',
    'https://www.instagram.com/criador/shop/',
  ];

  for (const link of linksShop) {
    router.invalidateGrupoConfigCache(group);
    sentMessages = [];
    const msg = makeMessage('Confira este produto: ' + link);
    await router.handleMessage(makeSocket(), msg);
    assert.equal(sentMessages.length, 2, 'deve bloquear ' + link);
    assert.deepEqual(sentMessages[0].delete, msg.key);
  }
});

test('Anti-Link bloqueia convites e campanhas para entrar no Instagram', async () => {
  const linksConvite = [
    'https://www.instagram.com/invite/friend/',
    'https://www.instagram.com/accounts/emailsignup/',
    'https://www.instagram.com/criador/?referral_code=ABC123',
  ];

  for (const link of linksConvite) {
    router.invalidateGrupoConfigCache(group);
    sentMessages = [];
    const msg = makeMessage('Entre no Instagram pelo meu convite: ' + link);
    await router.handleMessage(makeSocket(), msg);
    assert.equal(sentMessages.length, 2, 'deve bloquear ' + link);
    assert.deepEqual(sentMessages[0].delete, msg.key);
  }
});

test('Anti-Link bloqueia redirecionadores externos l.instagram.com', async () => {
  const msg = makeMessage('Acesse: https://l.instagram.com/?u=https%3A%2F%2Fsite-malicioso.example%2F');

  await router.handleMessage(makeSocket(), msg);

  assert.equal(sentMessages.length, 2, 'deve apagar a mensagem e avisar o grupo');
  assert.deepEqual(sentMessages[0].delete, msg.key);
});

test('Anti-Link continua bloqueando mensagens com TikTok e outro domínio não autorizado', async () => {
  const msg = makeMessage(
    'Vídeo do TikTok: https://www.tiktok.com/@criador/video/123456 e oferta: https://site-malicioso.example.com/oferta'
  );

  await router.handleMessage(makeSocket(), msg);

  assert.equal(sentMessages.length, 2, 'deve apagar a mensagem e avisar o grupo');
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.match(sentMessages[1].text, /removida pelo Anti-Link/);
});

test('Anti-Link não confunde domínios que apenas imitam o TikTok', async () => {
  const msg = makeMessage('Acesse: https://tiktok.com.site-falso.example/oferta');

  await router.handleMessage(makeSocket(), msg);

  assert.equal(sentMessages.length, 2, 'deve apagar a mensagem e avisar o grupo');
  assert.deepEqual(sentMessages[0].delete, msg.key);
});

test('pagamento nativo sem URL causa banimento imediato mesmo com bot off e modo adv', async () => {
  currentConfig.antiLinkMode = 'adv';
  const msg = makeMessage('');
  msg.key.id = 'native-payment-router-test';
  msg.message = { requestPaymentMessage: { noteMessage: { conversation: 'Solicitacao' } } };
  await router.handleMessage(makeSocket(), msg);
  assert.deepEqual(moderationOrder, ['remove', 'delete']);
  assert.equal(participantRemovals.length, 1);
  assert.deepEqual(participantRemovals[0].participants, [member]);
});

test('metadados de pagamento sem texto passam pela triagem do roteador', async () => {
  const msg = makeMessage('');
  msg.key.id = 'metadata-payment-router-test';
  msg.message = { paymentExtendedMetadata: {} };
  await router.handleMessage(makeSocket(), msg);
  assert.deepEqual(moderationOrder, ['remove', 'delete']);
});

test('Sentinela encaminha pagamento sem URL ao socket administrativo', async () => {
  const msg = makeMessage('');
  msg.key.id = 'sentinel-payment-router-test';
  msg.message = { requestPaymentMessage: {} };
  const sock = makeSocket();
  sock.user = { id: '5511000000000@s.whatsapp.net' };
  await router.processObservedMessageForFilters(sock, msg);
  assert.deepEqual(moderationOrder, ['remove', 'delete']);
});
