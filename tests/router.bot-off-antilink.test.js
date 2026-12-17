'use strict';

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

test.beforeEach(() => {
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

test('com /bot off, comandos continuam desligados mesmo que não haja link', async () => {
  await router.handleMessage(makeSocket(), makeMessage('!menu'));

  assert.deepEqual(sentMessages, []);
});

test('com /bot off e Anti-Link desativado, links não são moderados', async () => {
  currentConfig = { botAtivo: false, antiLink: false, linksPermitidos: [] };
  router.invalidateGrupoConfigCache(group);

  await router.handleMessage(makeSocket(), makeMessage('https://site-malicioso.example.com/oferta'));

  assert.deepEqual(sentMessages, []);
});


test('Anti-Link nao bloqueia apenas @all nem marcacoes individuais em massa', async () => {
  const msg = makeMessage('');
  msg.message = { extendedTextMessage: { text: '', contextInfo: {
    nonJidMentions: ['@all'],
    mentionedJid: Array.from({ length: 45 }, (_, index) => '5511000000' + String(index).padStart(3, '0') + '@s.whatsapp.net'),
  } } };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(sentMessages, [], 'marcar pessoas ou @all sem link externo nao e violacao');
});

test('Anti-Link remove referencia invisivel a outro grupo combinada com @all', async () => {
  const msg = makeMessage('');
  msg.message = { extendedTextMessage: { text: '\u200B', contextInfo: {
    nonJidMentions: ['@all'],
    groupMentions: [{ groupJid: '120363999999999999@g.us', groupSubject: 'Grupo externo' }],
  } } };

  await router.handleMessage(makeSocket(), msg);

  assert.equal(sentMessages.length, 2);
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.equal(participantRemovals.length, 1);
  assert.deepEqual(moderationOrder, ['remove', 'delete'], 'deve remover o autor antes de apagar a mensagem');
  assert.deepEqual(participantRemovals[0], { jid: group, participants: [member], action: 'remove' });
  assert.match(sentMessages[1].text, /foi removido do grupo/);
});

test('Anti-Link nao bloqueia referencia ao proprio grupo', async () => {
  const msg = makeMessage('');
  msg.message = { extendedTextMessage: { text: '', contextInfo: {
    groupMentions: [{ groupJid: group, groupSubject: 'Grupo atual' }],
  } } };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(sentMessages, []);
});

test('Anti-Link bloqueia convite nativo de outro grupo sem URL no texto', async () => {
  const msg = makeMessage('');
  msg.message = { ephemeralMessage: { message: { groupInviteMessage: {
    inviteCode: 'AbCdEf123456', groupJid: '120363999999999999@g.us', groupName: 'Grupo externo',
  } } } };

  await router.handleMessage(makeSocket(), msg);

  assert.equal(sentMessages.length, 2);
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.equal(participantRemovals.length, 1);
  assert.deepEqual(moderationOrder, ['remove', 'delete'], 'convite nativo tambem deve remover antes de apagar');
});

test('Anti-Link identifica URL com caracteres invisiveis inseridos no endereco', async () => {
  const msg = makeMessage('Acesse https://site\u200B-malicioso.example/oferta');

  await router.handleMessage(makeSocket(), msg);

  assert.equal(sentMessages.length, 2);
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.equal(participantRemovals.length, 0);
});

test('administradores podem compartilhar referencias a outros grupos', async () => {
  const msg = makeMessage('');
  msg.message = { extendedTextMessage: { text: '', contextInfo: {
    groupMentions: [{ groupJid: '120363999999999999@g.us' }],
  } } };
  grupoHandler.isAdmin = async () => true;

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(sentMessages, []);
});


test('links comuns apagam apenas a mensagem e n?o removem o autor', async () => {
  const msg = makeMessage('Confira https://site-malicioso.example/oferta');
  await router.handleMessage(makeSocket(), msg);
  assert.equal(sentMessages.length, 2);
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.equal(participantRemovals.length, 0);
});

test('se a remo??o do participante falhar, informa que a puni??o n?o foi conclu?da', async () => {
  const msg = makeMessage('');
  msg.message = { extendedTextMessage: { text: '', contextInfo: { groupMentions: [{ groupJid: '120363999999999999@g.us' }] } } };
  const sock = makeSocket();
  sock.groupParticipantsUpdate = async () => { moderationOrder.push('remove'); throw new Error('bot n?o ? administrador'); };
  await router.handleMessage(sock, msg);
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.deepEqual(moderationOrder, ['remove', 'delete'], 'a tentativa de remocao deve vir antes da exclusao mesmo quando falha');
  assert.match(sentMessages[1].text, /n?o consegui remover o participante/);
});

test('Anti-Link encontra links dentro de RequestPaymentMessage.noteMessage, remove autor e apaga a mensagem', async () => {
  const msg = {
    key: { remoteJid: group, participant: member },
    pushName: 'Membro',
    message: {
      requestPaymentMessage: {
        currencyCodeIso4217: 'BRL',
        amount1000: 0,
        noteMessage: {
          extendedTextMessage: {
            text: 'NOVO GRUPO: https://chat.whatsapp.com/Convite123456',
          },
        },
      },
    },
  };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, ['remove', 'delete']);
  assert.deepEqual(participantRemovals, [{ jid: group, participants: [member], action: 'remove' }]);
  assert.equal(sentMessages.length, 2);
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.match(sentMessages[1].text, /removido/);
  assert.match(sentMessages[1].text, /apagada/);
});

test('Anti-Link não pune mensagem nativa de pagamento sem link', async () => {
  const msg = {
    key: { remoteJid: group, participant: member },
    pushName: 'Membro',
    message: {
      requestPaymentMessage: {
        currencyCodeIso4217: 'BRL',
        amount1000: 0,
        noteMessage: { conversation: 'Pagamento combinado pessoalmente.' },
      },
    },
  };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, []);
  assert.deepEqual(participantRemovals, []);
  assert.deepEqual(sentMessages, []);
});

test('Anti-Link respeita a lista branca para links dentro de noteMessage', async () => {
  currentConfig = { botAtivo: false, antiLink: true, linksPermitidos: ['example.com'] };
  router.invalidateGrupoConfigCache(group);
  const msg = {
    key: { remoteJid: group, participant: member },
    pushName: 'Membro',
    message: {
      sendPaymentMessage: {
        noteMessage: {
          extendedTextMessage: { text: 'Informação: https://example.com/pagina' },
        },
      },
    },
  };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, []);
  assert.deepEqual(participantRemovals, []);
  assert.deepEqual(sentMessages, []);
});

test('Anti-Link não pune administradores por mensagens nativas de pagamento', async () => {
  grupoHandler.isAdmin = async () => true;
  const msg = {
    key: { remoteJid: group, participant: member },
    pushName: 'Administrador',
    message: {
      requestPaymentMessage: {
        noteMessage: {
          conversation: 'Link de teste: https://chat.whatsapp.com/Convite123456',
        },
      },
    },
  };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, []);
  assert.deepEqual(participantRemovals, []);
  assert.deepEqual(sentMessages, []);
});

test('Anti-Link analisa links dentro de associatedChildMessage usado em respostas associadas', async () => {
  const msg = {
    key: { remoteJid: group, participant: member },
    pushName: 'Membro',
    message: {
      associatedChildMessage: {
        message: {
          extendedTextMessage: {
            text: 'Novo grupo: https://chat.whatsapp.com/ConviteFilho123456',
          },
        },
      },
    },
  };

  await router.handleMessage(makeSocket(), msg);

  assert.deepEqual(moderationOrder, ['remove', 'delete']);
  assert.deepEqual(participantRemovals, [{ jid: group, participants: [member], action: 'remove' }]);
  assert.equal(sentMessages.length, 2);
  assert.deepEqual(sentMessages[0].delete, msg.key);
  assert.match(sentMessages[1].text, /foi removido do grupo/);
  assert.match(sentMessages[1].text, /mensagem também foi apagada/);
});
