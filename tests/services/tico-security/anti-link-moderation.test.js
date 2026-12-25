'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { processAntiLinkMessage } = require('../../../src/services/tico-security/anti-link-moderation');

const group = '120363000000000000@g.us';
const member = '5511999999999@s.whatsapp.net';

function createContext(config, text) {
  const actions = [];
  const sock = {
    async sendMessage(_jid, payload) {
      actions.push(payload?.delete ? 'delete' : 'message');
      return {};
    },
    async groupParticipantsUpdate(_jid, participants, action) {
      actions.push(action);
      return participants.map(jid => ({ jid, status: 200 }));
    },
  };
  const msg = {
    key: { remoteJid: group, participant: member, id: 'message-1' },
    message: { conversation: text },
  };
  return {
    actions,
    args: {
      sock,
      msg,
      content: { conversation: text },
      jid: group,
      caption: text,
      senderJid: member,
      senderAlternateJids: [],
      cfgGrupo: config,
      getCachedGrupoConfig: async () => config,
      isAdmin: async () => false,
      getVerifiedGroupParticipant: async () => ({ id: member, notify: 'Membro' }),
      resolveDisplayName: async () => 'Membro',
      contactNames: {},
      isTikTokShopOrInviteLink: () => false,
      isInstagramShopOrInviteLink: () => false,
    },
  };
}

test('Anti-Link não pune frases comuns com a palavra ponto', async () => {
  const mensagens = [
    'um momento, deixe-me chegar em casa. estou no ponto de ônibus',
    'estou num ponto de ônibus',
    'te encontro no ponto da avenida',
    'aguarde no ponto do ônibus',
    'me encontra no ponto com calma',
    'a palavra ponto com calma aparece aqui',
    'o assunto ponto final desta conversa',
    'hoje fiquei no ponto com um amigo',
    'ele estava no ponto com os amigos',
    'coloque um ponto final no texto',
    'cheguei ao ponto final da linha',
    'foi um ponto alto da conversa',
  ];

  for (const texto of mensagens) {
    const context = createContext({ antiLink: true, antiLinkMode: 'adv_del' }, texto);
    assert.equal(await processAntiLinkMessage(context.args), false, texto);
    assert.deepEqual(context.actions, [], texto);
  }
});

test('Anti-Link aplica del sem advertência nem remoção', async () => {
  const context = createContext({ antiLink: true, antiLinkMode: 'del' }, 'https://site.example/oferta');
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['delete']);
});

test('Anti-Link aplica adv sem apagar nem remover', async () => {
  const context = createContext({ antiLink: true, antiLinkMode: 'adv' }, 'https://site.example/oferta');
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['message']);
});

test('Anti-Link aplica ban e apaga a mensagem', async () => {
  const context = createContext({ antiLink: true, antiLinkMode: 'ban' }, 'https://site.example/oferta');
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['remove', 'delete', 'message']);
});

test('Anti-Link aplica adv del', async () => {
  const context = createContext({ antiLink: true, antiLinkMode: 'adv_del' }, 'https://site.example/oferta');
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['delete', 'message']);
});

test('convites de grupos herdam o Anti-Link antigo enquanto antiLinkGp não for definido', async () => {
  const context = createContext(
    { antiLink: true, antiLinkGp: null, antiLinkGpMode: 'ban' },
    'Entre no grupo: https://chat.whatsapp.com/AbCdEf123456',
  );
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['remove', 'delete', 'message']);
});

test('desativar Anti-Link de Grupos libera convites sem desligar o Anti-Link comum', async () => {
  const context = createContext(
    { antiLink: true, antiLinkGp: false, antiLinkMode: 'ban' },
    'Entre no grupo: https://chat.whatsapp.com/AbCdEf123456',
  );
  assert.equal(await processAntiLinkMessage(context.args), false);
  assert.deepEqual(context.actions, []);
});

test('Anti-Link de Grupos pode funcionar com Anti-Link principal desligado', async () => {
  const context = createContext(
    { antiLink: false, antiLinkGp: true, antiLinkGpMode: 'adv' },
    'Entre no grupo: https://chat.whatsapp.com/AbCdEf123456',
  );
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['message']);
});

test('administradores não recebem consequências automáticas', async () => {
  const context = createContext({ antiLink: true, antiLinkMode: 'ban' }, 'https://site.example/oferta');
  context.args.isAdmin = async () => true;
  assert.equal(await processAntiLinkMessage(context.args), false);
  assert.deepEqual(context.actions, []);
});

test('domínios na lista branca continuam liberados', async () => {
  const context = createContext(
    { antiLink: true, antiLinkMode: 'ban', linksPermitidos: ['example.com'] },
    'https://example.com/pagina',
  );
  assert.equal(await processAntiLinkMessage(context.args), false);
  assert.deepEqual(context.actions, []);
});


test('ignora comandos de gestão com qualquer prefixo padrão ou personalizado do grupo', async () => {
  const GrupoConfig = require('../../../src/models/GrupoConfig');
  const { setGroupPrefix } = require('../../../src/utils/prefixos');
  const originalUpdate = GrupoConfig.findOneAndUpdate;
  GrupoConfig.findOneAndUpdate = async () => ({});

  try {
    await setGroupPrefix(group, '$');
    for (const prefix of ['!', '.', '/', ',', '#', '$']) {
      const context = createContext(
        { antiLink: true, antiLinkMode: 'del', antiLinkGp: false },
        prefix + 'permlink site.example',
      );
      assert.equal(await processAntiLinkMessage(context.args), false, prefix);
      assert.deepEqual(context.actions, [], prefix);
    }
  } finally {
    await setGroupPrefix(group, '!');
    GrupoConfig.findOneAndUpdate = originalUpdate;
  }
});

test('Anti-Link analisa URL em botão interativo mesmo sem legenda textual', async () => {
  const context = createContext({ antiLink: true, antiLinkMode: 'del' }, '');
  context.args.content = {
    interactiveMessage: {
      nativeFlowMessage: {
        buttons: [{
          name: 'cta_url',
          buttonParamsJson: JSON.stringify({ display_text: 'Abrir', url: 'https://site-malicioso.example/oferta' }),
        }],
      },
    },
  };
  context.args.msg.message = context.args.content;
  context.args.caption = '';

  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['delete']);
});


test('Anti-Link bloqueia domínios disfarçados com hxxps e [.]', async () => {
  const context = createContext(
    { antiLink: true, antiLinkMode: 'del', antiLinkGp: false },
    'Acesse hxxps://site[.]malicioso[.]com/oferta',
  );
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['delete']);
});

test('Anti-Link de Grupos não pune o compartilhamento do convite do próprio grupo', async () => {
  const context = createContext(
    { antiLink: false, antiLinkGp: true, antiLinkGpMode: 'ban' },
    '',
  );
  context.args.content = {
    groupInviteMessage: {
      inviteCode: 'MeuConvite123456',
      groupJid: group,
    },
  };
  context.args.msg.message = context.args.content;

  assert.equal(await processAntiLinkMessage(context.args), false);
  assert.deepEqual(context.actions, []);
});


test('Anti-Link bloqueia URLs com IPv4 válido não autorizado', async () => {
  const context = createContext(
    { antiLink: true, antiLinkMode: 'del', antiLinkGp: false },
    'Painel: http://192.168.1.10:8080/admin',
  );
  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['delete']);
});


test('Anti-Link analisa notas de fatura, lembretes e divisões de pagamento', async () => {
  const paymentPayloads = [
    {
      invoiceMessage: {
        note: 'Confira a fatura: https://fatura.example/pagar',
      },
    },
    {
      paymentReminderMessage: {
        description: 'Acesse https://cobranca.example/pagar',
      },
    },
    {
      splitPaymentMessage: {
        description: 'Confira https://divisao.example/conta',
      },
    },
  ];

  for (const content of paymentPayloads) {
    const context = createContext(
      { antiLink: true, antiLinkMode: 'del', antiLinkGp: false },
      '',
    );
    context.args.content = content;
    context.args.msg.message = content;
    context.args.caption = '';

    assert.equal(await processAntiLinkMessage(context.args), true);
    assert.deepEqual(context.actions, ['delete']);
  }
});


test('diagnóstico de pagamento regista etapas sem expor links, conteúdo ou JIDs', async () => {
  const context = createContext(
    { antiLink: true, antiLinkGp: null, antiLinkGpMode: 'adv_del' },
    '',
  );
  const content = {
    extendedTextMessage: {
      text: 'Payment message · Amount unavailable',
      paymentLinkMetadata: {
        provider: {
          paramsJson: JSON.stringify({
            url: 'https://chat.whatsapp.com/SecretInvite123456',
          }),
        },
      },
      paymentExtendedMetadata: {
        messageParamsJson: JSON.stringify({
          redirectUrl: 'https://whatsapp.com/channel/SecretChannel123456',
        }),
      },
    },
  };
  context.args.content = content;
  context.args.msg.message = content;
  context.args.caption = '';
  context.args.senderAlternateJids = ['123456789012345@lid'];

  const previousEnv = process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS;
  const previousInfo = console.info;
  const logs = [];
  process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS = 'true';
  console.info = (...args) => logs.push(args.join(' '));

  try {
    assert.equal(await processAntiLinkMessage(context.args), true);
  } finally {
    if (previousEnv === undefined) delete process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS;
    else process.env.TICO_ANTILINK_PAYMENT_DIAGNOSTICS = previousEnv;
    console.info = previousInfo;
  }

  const output = logs.join('\n');
  assert.match(output, /received_by_anti_link/);
  assert.match(output, /filters_enabled/);
  assert.match(output, /identity_verified/);
  assert.match(output, /detectedGroupInvite/);
  assert.match(output, /alternateSenderDomains/);
  assert.match(output, /urlFieldNames/);
  for (const sensitiveValue of [
    'SecretInvite123456',
    'SecretChannel123456',
    'chat.whatsapp.com',
    'whatsapp.com/channel',
    '5511999999999',
    '123456789012345',
  ]) {
    assert.equal(output.includes(sensitiveValue), false, sensitiveValue);
  }
});
