'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizarDominio,
  extrairDominiosDeLinks,
  dominioEstaPermitido,
  todosLinksPermitidos,
  isGroupMigrationSpam,
  isPaymentMessageContent,
  contemLinkConviteWhatsApp,
  removerLinksDeGrupoDaAnalise,
} = require('../../src/utils/links');

test('normaliza domínio e remove esquema, www e caminho', () => {
  assert.equal(normalizarDominio('https://www.YouTube.com/watch?v=123'), 'youtube.com');
  assert.equal(normalizarDominio('youtube.com'), 'youtube.com');
  assert.equal(normalizarDominio('não é um domínio'), null);
});

test('extrai links com e sem protocolo sem confundir e-mail com URL', () => {
  assert.deepEqual(
    extrairDominiosDeLinks('Veja https://www.youtube.com/watch?v=1 e example.com, mas não envie para pessoa@example.com'),
    ['youtube.com', 'example.com'],
  );
});

test('domínio autorizado permite subdomínios, mas não domínios parecidos', () => {
  assert.equal(dominioEstaPermitido('m.youtube.com', ['youtube.com']), true);
  assert.equal(dominioEstaPermitido('youtube.com.evil.test', ['youtube.com']), false);
});

test('uma mensagem com link permitido e outro bloqueado não passa', () => {
  assert.equal(todosLinksPermitidos('youtube.com e https://evil.test/x', ['youtube.com']), false);
  assert.equal(todosLinksPermitidos('youtube.com e m.youtube.com', ['youtube.com']), true);
  assert.equal(todosLinksPermitidos('sem link aqui', ['youtube.com']), false);
});


test('classifica anúncios falsos de migração com convite para outro grupo', () => {
  const mensagem = [
    'PESSOAL, ESTAMOS TROCANDO DE GRUPO!',
    'ESSE GRUPO SERÁ APAGADO! ENTREM NO NOVO GRUPO ANTES DESTE SER APAGADO!',
    'https://chat.whatsapp.com/ABC123',
    'https://chat.whatsapp.com/DEF456',
    'https://whatsapp.com/channel/XYZ',
    'https://t.me/ExemploBot?start=ref',
  ].join(' ');

  assert.equal(isGroupMigrationSpam(mensagem), true);
  assert.equal(todosLinksPermitidos(mensagem, ['chat.whatsapp.com', 'whatsapp.com', 't.me']), true);
});

test('não classifica links comuns ou anúncios sem link de convite', () => {
  assert.equal(isGroupMigrationSpam('Veja nosso vídeo: https://youtube.com/watch?v=123'), false);
  assert.equal(isGroupMigrationSpam('Estamos trocando de grupo; avisaremos em reunião.'), false);
  assert.equal(isGroupMigrationSpam('Entre no grupo de estudo: https://example.com/estudo'), false);
});


test('reconhece mensagens nativas de pagamento do WhatsApp', () => {
  assert.equal(isPaymentMessageContent({
    requestPaymentMessage: { noteMessage: { conversation: 'convite suspeito' } },
  }), true);
  assert.equal(isPaymentMessageContent({
    sendPaymentMessage: { noteMessage: { conversation: 'texto' } },
  }), true);
  assert.equal(isPaymentMessageContent({
    ephemeralMessage: {
      message: { requestPaymentMessage: { amount1000: 0 } },
    },
  }), true);
  assert.equal(isPaymentMessageContent({
    viewOnceMessageV2: {
      message: { paymentInviteMessage: { serviceType: 1 } },
    },
  }), true);
  assert.equal(isPaymentMessageContent({
    extendedTextMessage: { text: 'Mensagem comum com um link https://example.com' },
  }), false);
});


test('reconhece endereços IPv4 com protocolo, porta e caminho', () => {
  assert.equal(normalizarDominio('http://192.168.1.10:8080/admin'), '192.168.1.10');
  assert.deepEqual(extrairDominiosDeLinks('Acesse http://192.168.1.10:8080/admin'), ['192.168.1.10']);
  assert.deepEqual(extrairDominiosDeLinks('Endereço inválido: http://999.999.999.999/login'), []);
});


test('reconhece todos os tipos nativos adicionais de mensagens de pagamento do Baileys', () => {
  const fields = [
    'paymentReminderMessage',
    'splitPaymentMessage',
    'splitPaymentUpdateMessage',
    'paymentDetailsMessage',
  ];

  for (const field of fields) {
    assert.equal(isPaymentMessageContent({ [field]: {} }), true, field);
    assert.equal(isPaymentMessageContent({
      ephemeralMessage: { message: { [field]: {} } },
    }), true, field + ' dentro de envelope temporário');
  }

  assert.equal(isPaymentMessageContent({
    extendedTextMessage: { text: 'Texto comum: https://example.com' },
  }), false);
});


test('classifica ExtendedTextMessage com metadados de link de pagamento como pagamento', () => {
  assert.equal(isPaymentMessageContent({
    extendedTextMessage: {
      text: 'Payment message · Amount unavailable',
      paymentLinkMetadata: {
        provider: { paramsJson: JSON.stringify({ url: 'https://chat.whatsapp.com/Convite123456' }) },
      },
    },
  }), true);

  assert.equal(isPaymentMessageContent({
    ephemeralMessage: {
      message: {
        extendedTextMessage: {
          linkPreviewMetadata: {
            paymentLinkMetadata: { provider: { paramsJson: '{}' } },
          },
          paymentExtendedMetadata: { messageParamsJson: '{}' },
        },
      },
    },
  }), true);

  assert.equal(isPaymentMessageContent({
    extendedTextMessage: {
      text: 'Resposta a uma mensagem citada',
      contextInfo: {
        quotedMessage: {
          extendedTextMessage: {
            paymentLinkMetadata: { provider: { paramsJson: '{}' } },
          },
        },
      },
    },
  }), false);
});


test('reconhece convites e canais apenas nos endereços oficiais do WhatsApp', () => {
  assert.equal(contemLinkConviteWhatsApp('https://chat.whatsapp.com/InviteCode123456'), true);
  assert.equal(contemLinkConviteWhatsApp('https://www.chat.whatsapp.com/InviteCode123456'), true);
  assert.equal(contemLinkConviteWhatsApp('https://www.whatsapp.com/channel/Channel123'), true);
  assert.equal(contemLinkConviteWhatsApp('https://whatsapp.com/channel/Channel123'), true);

  const lookalikes = [
    'https://notchat.whatsapp.com/InviteCode123456',
    'https://evilwhatsapp.com/channel/Channel123',
    'https://chat.whatsapp.com.evil.example/InviteCode123456',
    'https://whatsapp.com.evil.example/channel/Channel123',
    'https://whatsapp.com/channels/Channel123',
  ];
  for (const link of lookalikes) {
    assert.equal(contemLinkConviteWhatsApp(link), false, link);
  }
});

test('remove apenas convites oficiais e preserva domínios parecidos', () => {
  const text = [
    'Convite: https://chat.whatsapp.com/InviteCode123456',
    'Canal: https://whatsapp.com/channel/Channel123',
    'Falso: https://notchat.whatsapp.com/path',
    'Outro falso: https://evilwhatsapp.com/channel/Channel123',
  ].join(' | ');

  const remaining = removerLinksDeGrupoDaAnalise(text);
  assert.equal(remaining.includes('chat.whatsapp.com/InviteCode123456'), false);
  assert.equal(remaining.includes('https://whatsapp.com/channel/Channel123'), false);
  assert.equal(remaining.includes('notchat.whatsapp.com'), true);
  assert.equal(remaining.includes('evilwhatsapp.com'), true);
  assert.deepEqual(extrairDominiosDeLinks(remaining), [
    'notchat.whatsapp.com',
    'evilwhatsapp.com',
  ]);
});

test('domínios parecidos não activam a regra de migração de grupo', () => {
  const text = 'Este grupo será apagado. Entrem no novo grupo: https://notchat.whatsapp.com/InviteCode123456';
  assert.equal(isGroupMigrationSpam(text), false);
});
