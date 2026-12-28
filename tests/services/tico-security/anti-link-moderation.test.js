'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { processAntiLinkMessage } = require('../../../src/services/tico-security/anti-link-moderation');

const group = '120363000000000000@g.us';
const member = '5511999999999@s.whatsapp.net';

function createContext(config, text) {
  const actions = [];
  const auditEvents = [];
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
      antiLinkAudit: {
        registrarEtapaAntiLink: event => auditEvents.push(event),
      },
      auditContext: {
        incidenteId: 'incidente-teste-anti-link',
        correlacaoId: 'correlacao-teste-anti-link',
        mensagemId: 'message-1',
        grupoJid: group,
        origemSocket: 'sentinela',
        tiposMensagem: ['conversation'],
      },
    },
    auditEvents,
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
    assert.deepEqual(context.actions, ['remove', 'delete', 'message']);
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


test('domínios parecidos com WhatsApp não são tratados como convites de grupo', async () => {
  const lookalikes = [
    'https://notchat.whatsapp.com/InviteCode123456',
    'https://evilwhatsapp.com/channel/Channel123',
    'https://chat.whatsapp.com.evil.example/InviteCode123456',
  ];

  for (const text of lookalikes) {
    const context = createContext(
      { antiLink: false, antiLinkGp: true, antiLinkGpMode: 'del' },
      text,
    );
    assert.equal(await processAntiLinkMessage(context.args), false, text);
    assert.deepEqual(context.actions, [], text);
  }
});

test('domínio parecido continua a ser analisado pelo Anti-Link comum', async () => {
  const context = createContext(
    { antiLink: true, antiLinkGp: false, antiLinkMode: 'del' },
    'https://notchat.whatsapp.com/InviteCode123456',
  );

  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['delete']);
});


test('moderação usa os metadados de pagamento do envelope original recebido do Baileys', async () => {
  const context = createContext(
    { antiLink: true, antiLinkGp: true, antiLinkGpMode: 'del' },
    '',
  );
  const unwrappedContent = {
    extendedTextMessage: {
      text: 'Payment message · Amount unavailable',
    },
  };
  const rawMessage = {
    ephemeralMessage: {
      message: unwrappedContent,
    },
    paymentLinkMetadata: {
      provider: {
        paramsJson: JSON.stringify({
          url: 'https://chat.whatsapp.com/OuterPaymentInvite123456',
        }),
      },
    },
  };

  context.args.content = unwrappedContent;
  context.args.rawMessage = rawMessage;
  context.args.msg.message = rawMessage;
  context.args.caption = '';

  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['remove', 'delete', 'message']);
});

test('Sentinela provoca banimento de contingência quando o Anti-Link não consegue apagar a mensagem', async () => {
  const context = createContext(
    { antiLink: true, antiLinkMode: 'adv_del', antiLinkGp: false },
    'https://site-malicioso.example/oferta',
  );
  context.args.banOnDeleteFailure = true;
  context.args.sock.sendMessage = async (_jid, payload) => {
    context.actions.push(payload?.delete ? 'delete' : 'message');
    if (payload?.delete) throw new Error('mensagem não disponível para o socket principal');
    return {};
  };

  const result = await processAntiLinkMessage(context.args);

  assert.equal(result, true);
  assert.deepEqual(context.actions, ['delete', 'remove', 'message']);
});

test('falha ao apagar no fluxo normal não provoca banimento automático', async () => {
  const context = createContext(
    { antiLink: true, antiLinkMode: 'adv_del', antiLinkGp: false },
    'https://site-malicioso.example/oferta',
  );
  context.args.sock.sendMessage = async (_jid, payload) => {
    context.actions.push(payload?.delete ? 'delete' : 'message');
    if (payload?.delete) throw new Error('mensagem não disponível');
    return {};
  };

  const result = await processAntiLinkMessage(context.args);

  assert.equal(result, true);
  assert.deepEqual(context.actions, ['delete', 'message']);
});

test('diagnóstico de normalização não classifica expressões portuguesas comuns como obfuscação', async () => {
  const context = createContext(
    { antiLink: true, antiLinkMode: 'del', antiLinkGp: false },
    'Estou no ponto de ônibus e depois sigo para casa.',
  );

  assert.equal(await processAntiLinkMessage(context.args), false);
  const extraction = context.auditEvents.find(event => event.etapa === 'extracao');

  assert.ok(extraction);
  assert.equal(extraction.analise.separadoresDominioObfuscados, 0);
  assert.equal(extraction.analise.esquemasObfuscados, 0);
});

test('auditoria Anti-Link detalha extração, normalização, decisão e identidade PN/LID sem guardar texto ou URL', async () => {
  const context = createContext(
    { antiLink: true, antiLinkMode: 'del', antiLinkGp: false },
    'Acesse hxxps://site[.]malicioso[.]com/oferta\u200B',
  );

  assert.equal(await processAntiLinkMessage(context.args), true);
  assert.deepEqual(context.actions, ['delete']);

  const extraction = context.auditEvents.find(event => event.etapa === 'extracao');
  const detection = context.auditEvents.find(event => event.etapa === 'deteccao');
  const configuration = context.auditEvents.find(event => event.etapa === 'configuracao');
  const identity = context.auditEvents.find(event => event.etapa === 'identidade');
  const decision = context.auditEvents.find(event =>
    event.etapa === 'decisao' && event.motivo === 'link-fora-da-lista-branca'
  );

  assert.ok(extraction);
  assert.ok(extraction.analise.camposTextoExtraidos.includes('conversation'));
  assert.ok(extraction.analise.caracteresExtraidos > 0);
  assert.equal(extraction.analise.caracteresFormatacaoInvisivel, 1);
  assert.equal(extraction.analise.esquemasObfuscados, 1);
  assert.ok(extraction.analise.separadoresDominioObfuscados > 0);

  assert.ok(detection);
  assert.equal(detection.deteccao.tipo, 'url');
  assert.ok(detection.deteccao.dominiosDetectados > 0);
  assert.ok(detection.deteccao.indicadores.includes('formatacao-invisivel-removida'));
  assert.ok(configuration);
  assert.equal(configuration.configuracao.antiLinkAtivo, true);
  assert.equal(configuration.configuracao.antiLinkGpAtivo, false);

  assert.ok(identity);
  assert.equal(identity.identidade.estado, 'validada');
  assert.equal(identity.identidade.tipoRemetente, 'pn');
  assert.equal(identity.identidade.tipoParticipante, 'pn');
  assert.equal(identity.identidade.fonteValidacao, 'metadados-grupo');
  assert.equal(identity.identidade.papelNoGrupo, 'membro');
  assert.ok(decision);
  assert.equal(decision.deteccao.linkBloqueado, true);

  const serializedAudit = JSON.stringify(context.auditEvents);
  assert.equal(serializedAudit.includes('site.malicioso.com'), false);
  assert.equal(serializedAudit.includes('hxxps://'), false);
  assert.equal(serializedAudit.includes('Acesse'), false);
});

test('auditoria identifica campos URL em metadados de pagamento sem guardar os valores', async () => {
  const context = createContext(
    { antiLink: true, antiLinkMode: 'del', antiLinkGp: false },
    '',
  );
  const unwrappedContent = {
    extendedTextMessage: { text: 'Pagamento estruturado' },
  };
  const rawMessage = {
    ephemeralMessage: { message: unwrappedContent },
    paymentLinkMetadata: {
      provider: {
        paramsJson: JSON.stringify({
          redirectUrl: 'https://pagamento-secreto.example/checkout?token=segredo',
        }),
      },
    },
  };

  context.args.content = unwrappedContent;
  context.args.rawMessage = rawMessage;
  context.args.msg.message = rawMessage;
  context.args.caption = '';

  assert.equal(await processAntiLinkMessage(context.args), true);

  const extraction = context.auditEvents.find(event => event.etapa === 'extracao');
  assert.ok(extraction);
  assert.equal(extraction.analise.providerParamsParseados, true);
  assert.equal(extraction.analise.metadadosPagamentoPresentes, true);
  assert.equal(extraction.analise.quantidadeCamposUrlPagamento, 1);
  assert.ok(extraction.analise.camposUrlPagamento.includes('redirectUrl'));

  const serializedAudit = JSON.stringify(context.auditEvents);
  assert.equal(serializedAudit.includes('pagamento-secreto.example'), false);
  assert.equal(serializedAudit.includes('token=segredo'), false);
});

test('auditoria explica quando o Anti-Link suspende a moderação por identidade não confirmada', async () => {
  const context = createContext(
    { antiLink: true, antiLinkMode: 'ban', antiLinkGp: false },
    'https://site-malicioso.example/oferta',
  );
  context.args.getVerifiedGroupParticipant = async () => null;

  assert.equal(await processAntiLinkMessage(context.args), false);
  assert.deepEqual(context.actions, []);

  const identity = context.auditEvents.find(event => event.etapa === 'identidade');
  const decision = context.auditEvents.find(event =>
    event.etapa === 'decisao' && event.resultado === 'nao-confirmado'
  );
  assert.ok(identity);
  assert.equal(identity.identidade.estado, 'nao-resolvida');
  assert.equal(identity.identidade.fonteValidacao, 'nao-resolvido');
  assert.ok(decision);
  assert.equal(decision.motivo, 'moderacao-suspensa-por-identidade-nao-confirmada');
});

test('Anti-Link bane pagamentos nativos sem URL em todos os modos configurados', async () => {
  const payloads = [
    { requestPaymentMessage: { noteMessage: { conversation: 'Solicitacao' } } },
    { sendPaymentMessage: {} },
    { invoiceMessage: { note: 'Fatura' } },
    { ephemeralMessage: { message: { paymentReminderMessage: {} } } },
    { extendedTextMessage: { text: 'Pagamento', paymentLinkMetadata: {} } },
    { paymentExtendedMetadata: {} },
  ];
  for (const mode of ['del', 'adv', 'adv_del', 'ban']) {
    for (const content of payloads) {
      const context = createContext({ antiLink: true, antiLinkGp: false, antiLinkMode: mode }, '');
      context.args.content = content;
      context.args.msg.message = content;
      assert.equal(await processAntiLinkMessage(context.args), true);
      assert.deepEqual(context.actions, ['remove', 'delete', 'message']);
      const decision = context.auditEvents.find(event => event.motivo === 'mensagem-de-pagamento-proibida-banimento-imediato');
      assert.equal(decision.deteccao.mensagemPagamento, true);
      assert.equal(decision.deteccao.dominiosDetectados, 0);
    }
  }
});

test('Anti-Link preserva pagamentos quando desligado, admins e identidades nao verificadas', async () => {
  for (const scenario of ['disabled', 'admin', 'verified-admin', 'unknown']) {
    const context = createContext({ antiLink: scenario !== 'disabled', antiLinkGp: true }, '');
    context.args.content = { requestPaymentMessage: {} };
    context.args.msg.message = context.args.content;
    if (scenario === 'admin') context.args.isAdmin = async () => true;
    if (scenario === 'verified-admin') context.args.getVerifiedGroupParticipant = async () => ({ id: member, admin: 'admin' });
    if (scenario === 'unknown') context.args.getVerifiedGroupParticipant = async () => null;
    assert.equal(await processAntiLinkMessage(context.args), false, scenario);
    assert.deepEqual(context.actions, [], scenario);
  }
});

test('texto comum sobre PIX e resposta a pagamento antigo nao causam banimento', async () => {
  const context = createContext({ antiLink: true }, 'Eu fiz o pagamento por PIX');
  context.args.content = {
    extendedTextMessage: {
      text: context.args.caption,
      contextInfo: { quotedMessage: { requestPaymentMessage: {} } },
    },
  };
  context.args.msg.message = context.args.content;
  assert.equal(await processAntiLinkMessage(context.args), false);
  assert.deepEqual(context.actions, []);
});

test('pagamento com URL permitida ou legenda de comando ainda e banido uma unica vez', async () => {
  const context = createContext({ antiLink: true, antiLinkGp: true, antiLinkMode: 'adv', linksPermitidos: ['example.com'] }, '!permlink https://example.com');
  context.args.content = { requestPaymentMessage: { noteMessage: { conversation: context.args.caption } } };
  context.args.msg.message = context.args.content;
  context.args.deferConsequences = true;
  const requests = await processAntiLinkMessage(context.args);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].mode, 'ban');
  assert.deepEqual(context.actions, []);
  const { applyCombinedModerationConsequences } = require('../../../src/services/tico-security/group-message-moderation');
  await applyCombinedModerationConsequences({
    sock: context.args.sock, msg: context.args.msg, jid: group, requests,
  });
  assert.deepEqual(context.actions, ['remove', 'delete', 'message']);
});
