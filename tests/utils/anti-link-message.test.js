'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizarTextoParaDeteccaoLinks,
  extractMessageTextForLinkDetection,
  getPaymentLinkMetadataDiagnostics,
  extrairGruposMencionadosExternos,
  hasNativeGroupInviteMessage,
} = require('../../src/utils/anti-link-message');

const CURRENT = '120363000000000000@g.us';
const OTHER = '120363999999999999@g.us';

test('remove formatação invisível apenas da cópia para análise de URLs', () => {
  assert.equal(
    normalizarTextoParaDeteccaoLinks('https://site\u200B-malicioso.example/\u2060oferta'),
    'https://site-malicioso.example/oferta',
  );
  assert.equal(normalizarTextoParaDeteccaoLinks('mensagem normal'), 'mensagem normal');
});

test('extrai texto e links de noteMessage dentro de RequestPaymentMessage', () => {
  const content = {
    requestPaymentMessage: {
      currencyCodeIso4217: 'BRL',
      noteMessage: {
        extendedTextMessage: {
          text: 'NOVO GRUPO: https://chat.whatsapp.com/Convite123456',
        },
      },
    },
  };

  const text = extractMessageTextForLinkDetection(content);
  assert.match(text, /NOVO GRUPO/);
  assert.match(text, /chat\.whatsapp\.com\/Convite123456/);
});

test('mantém o texto extraído analisável após remover formatação invisível no endereço', () => {
  const content = {
    requestPaymentMessage: {
      noteMessage: {
        extendedTextMessage: {
          text: 'NOVO GRUPO: https://chat.whatsapp.com/Convite\u200B123456',
        },
      },
    },
  };

  const text = normalizarTextoParaDeteccaoLinks(extractMessageTextForLinkDetection(content));
  assert.match(text, /https:\/\/chat\.whatsapp\.com\/Convite123456/);
});

test('extrai texto de SendPaymentMessage mesmo dentro de envelope temporário', () => {
  const content = {
    ephemeralMessage: {
      message: {
        sendPaymentMessage: {
          noteMessage: {
            conversation: 'ENTRE AQUI: https://example.com/grupo',
          },
        },
      },
    },
  };

  assert.match(extractMessageTextForLinkDetection(content), /https:\/\/example\.com\/grupo/);
});

test('ignora links que aparecem apenas em mensagens citadas', () => {
  const content = {
    requestPaymentMessage: {
      noteMessage: {
        extendedTextMessage: {
          text: 'Pagamento combinado.',
          contextInfo: {
            quotedMessage: {
              conversation: 'Link antigo: https://chat.whatsapp.com/Convite123456',
            },
          },
        },
      },
    },
  };

  const text = extractMessageTextForLinkDetection(content);
  assert.match(text, /Pagamento combinado/);
  assert.doesNotMatch(text, /chat\.whatsapp\.com/);
});

test('não classifica URL de mídia como link compartilhado', () => {
  const content = {
    imageMessage: {
      url: 'https://mmg.whatsapp.net/media/arquivo',
      caption: 'Foto comum sem link.',
    },
  };

  const text = extractMessageTextForLinkDetection(content);
  assert.doesNotMatch(text, /mmg\.whatsapp\.net/);
  assert.match(text, /Foto comum/);
});

test('não trata @all nem uma lista de menções individuais como links', () => {
  const content = {
    extendedTextMessage: {
      text: '',
      contextInfo: {
        nonJidMentions: ['@all'],
        mentionedJid: Array.from({ length: 45 }, (_, index) => `${5511000000000 + index}@s.whatsapp.net`),
      },
    },
  };
  assert.deepEqual(extrairGruposMencionadosExternos(content, CURRENT), []);
});

test('identifica referência estruturada a outro grupo dentro de contextInfo', () => {
  const content = {
    ephemeralMessage: {
      message: {
        extendedTextMessage: {
          text: '\u200B',
          contextInfo: {
            nonJidMentions: ['@all'],
            groupMentions: [{ groupJid: OTHER, groupSubject: 'Outro grupo' }],
          },
        },
      },
    },
  };
  assert.deepEqual(extrairGruposMencionadosExternos(content, CURRENT), [OTHER]);
});

test('ignora referência ao próprio grupo e referências encontradas apenas em mensagem citada', () => {
  const content = {
    extendedTextMessage: {
      text: 'respondendo',
      contextInfo: {
        groupMentions: [{ groupJid: CURRENT }],
        quotedMessage: {
          extendedTextMessage: {
            contextInfo: { groupMentions: [{ groupJid: OTHER }] },
          },
        },
      },
    },
  };
  assert.deepEqual(extrairGruposMencionadosExternos(content, CURRENT), []);
});

test('reconhece convite nativo mesmo dentro de mensagem temporária ou pagamento', () => {
  assert.equal(hasNativeGroupInviteMessage({
    ephemeralMessage: { message: { groupInviteMessage: { inviteCode: 'AbCdEf123456' } } },
  }), true);
  assert.equal(hasNativeGroupInviteMessage({
    requestPaymentMessage: {
      noteMessage: { groupInviteMessage: { inviteCode: 'AbCdEf123456' } },
    },
  }), true);
  assert.equal(hasNativeGroupInviteMessage({ groupInviteMessage: { inviteCode: 'curto' } }), false);
  assert.equal(hasNativeGroupInviteMessage({ conversation: 'texto comum' }), false);
});


test('normaliza links disfarçados sem alterar a mensagem original', () => {
  const cases = [
    ['hxxps://site[.]malicioso[.]com/oferta', 'https://site.malicioso.com/oferta'],
    ['http://site(dot)malicioso(dot)com', 'http://site.malicioso.com'],
    ['site dot malicioso dot com/oferta', 'site.malicioso.com/oferta'],
    ['ｅｘａｍｐｌｅ．ｃｏｍ', 'example.com'],
  ];

  for (const [input, expected] of cases) {
    assert.equal(normalizarTextoParaDeteccaoLinks(input), expected, input);
  }
});

test('extrai URLs de parâmetros de botões interativos, mas ignora thumbnail e mensagem citada', () => {
  const content = {
    interactiveMessage: {
      nativeFlowMessage: {
        buttons: [{
          name: 'cta_url',
          buttonParamsJson: JSON.stringify({ url: 'https://site-malicioso.example/rota' }),
        }],
      },
      header: { jpegThumbnail: Buffer.from('https://nao-deve-ser-analisado') },
    },
    extendedTextMessage: {
      text: 'Resposta normal.',
      contextInfo: {
        quotedMessage: { conversation: 'https://link-citado.example' },
      },
    },
  };

  const extracted = extractMessageTextForLinkDetection(content);
  assert.match(extracted, /site-malicioso\.example/);
  assert.match(extracted, /Resposta normal/);
  assert.doesNotMatch(extracted, /nao-deve-ser-analisado/);
  assert.doesNotMatch(extracted, /link-citado\.example/);
});

test('ignora convite nativo do próprio grupo quando o grupo de destino está identificado', () => {
  const invite = {
    groupInviteMessage: {
      inviteCode: 'AbCdEf123456',
      groupJid: CURRENT,
    },
  };
  const externalInvite = {
    groupInviteMessage: {
      inviteCode: 'AbCdEf123456',
      groupJid: OTHER,
    },
  };

  assert.equal(hasNativeGroupInviteMessage(invite, CURRENT), false);
  assert.equal(hasNativeGroupInviteMessage(externalInvite, CURRENT), true);
  assert.equal(hasNativeGroupInviteMessage(invite), true,
    'sem o contexto do grupo atual, mantém o comportamento seguro anterior');
});


test('normaliza mais de um separador dot/ponto na mesma URL', () => {
  assert.equal(
    normalizarTextoParaDeteccaoLinks('site dot subdominio dot com/oferta'),
    'site.subdominio.com/oferta',
  );
  assert.equal(
    normalizarTextoParaDeteccaoLinks('site ponto malicioso ponto com/oferta'),
    'site.malicioso.com/oferta',
  );
});

test('não transforma expressões comuns com "ponto" em domínios', () => {
  const mensagens = [
    'um momento, deixe-me chegar em casa. estou no ponto de ônibus',
    'estou num ponto de ônibus',
    'te encontro no ponto da avenida',
    'aguarde no ponto do ônibus',
    'estou naquele ponto de referência',
    'me encontra no ponto com calma',
    'a palavra ponto com calma aparece aqui',
    'o assunto ponto final desta conversa',
    'hoje fiquei no ponto com um amigo',
    'ele estava no ponto com os amigos',
    'coloque um ponto final no texto',
    'cheguei ao ponto final da linha',
    'foi um ponto alto da conversa',
  ];

  for (const mensagem of mensagens) {
    assert.equal(normalizarTextoParaDeteccaoLinks(mensagem), mensagem, mensagem);
  }
});


test('extrai notas e URLs visíveis dos formatos adicionais de pagamento', () => {
  const content = {
    invoiceMessage: {
      note: 'NOVO GRUPO: https://chat.whatsapp.com/Fatura123456',
      token: 'https://token-opaco.nao-analisar.example',
    },
    paymentReminderMessage: {
      description: 'Pagar por aqui: https://pagamento-nao-autorizado.example/cobrar',
    },
    splitPaymentMessage: {
      description: 'Divisão disponível em https://divisao-nao-autorizada.example/pagar',
    },
    opaqueData: {
      paymentNoteMsgBody: 'Veja o aviso https://nota-pagamento.example/aviso',
      clientUrl: 'https://cliente-pagamento.example/continuar',
      qrUrl: 'https://qr-pagamento.example/pix',
    },
    sendPaymentMessage: {
      transactionData: 'https://transacao-opaca.nao-analisar.example',
      requestMessageKey: { id: 'https://id-opaco.nao-analisar.example' },
    },
  };

  const extracted = extractMessageTextForLinkDetection(content);
  assert.match(extracted, /chat\.whatsapp\.com\/Fatura123456/);
  assert.match(extracted, /pagamento-nao-autorizado\.example/);
  assert.match(extracted, /divisao-nao-autorizada\.example/);
  assert.match(extracted, /nota-pagamento\.example/);
  assert.match(extracted, /cliente-pagamento\.example/);
  assert.match(extracted, /qr-pagamento\.example/);
  assert.doesNotMatch(extracted, /token-opaco|transacao-opaca|id-opaco/);
});

test('extrai nota direta em string nos payloads RequestPayment e SendPayment', () => {
  const content = {
    requestPaymentMessage: {
      noteMessage: 'Link da cobrança: https://cobranca-request.example/pix',
    },
    sendPaymentMessage: {
      noteMessage: 'Confirmação em https://confirmacao-send.example/recibo',
    },
  };

  const extracted = extractMessageTextForLinkDetection(content);
  assert.match(extracted, /cobranca-request\.example/);
  assert.match(extracted, /confirmacao-send\.example/);
});


test('extrai links dos metadados de pagamento usando a estrutura protobuf do Baileys', () => {
  const { proto } = require('@whiskeysockets/baileys');
  const extendedText = proto.Message.ExtendedTextMessage.fromObject({
    text: 'Payment message · Amount unavailable',
    paymentLinkMetadata: {
      provider: {
        paramsJson: JSON.stringify({
          url: 'https://chat.whatsapp.com/GroupInvite123456',
          merchant_url: 'https://whatsapp.com/channel/Channel123456',
          deepLink: 'https://chat.whatsapp.com/DeepInvite123456',
          transactionToken: 'https://token-nao-analisar.example',
          paymentId: 'https://id-nao-analisar.example',
        }),
      },
    },
    paymentExtendedMetadata: {
      messageParamsJson: JSON.stringify({
        redirectUrl: 'https://chat.whatsapp.com/RedirectInvite123456',
        transactionData: 'https://transaction-nao-analisar.example',
      }),
    },
  });
  const encoded = proto.Message.ExtendedTextMessage.encode(extendedText).finish();
  const decoded = proto.Message.ExtendedTextMessage.decode(encoded);
  const content = { extendedTextMessage: decoded };

  const extracted = extractMessageTextForLinkDetection(content);
  assert.match(extracted, /chat\.whatsapp\.com\/GroupInvite123456/);
  assert.match(extracted, /whatsapp\.com\/channel\/Channel123456/);
  assert.match(extracted, /chat\.whatsapp\.com\/DeepInvite123456/);
  assert.match(extracted, /chat\.whatsapp\.com\/RedirectInvite123456/);
  assert.doesNotMatch(extracted, /token-nao-analisar|id-nao-analisar|transaction-nao-analisar/);

  const diagnostics = getPaymentLinkMetadataDiagnostics(content);
  assert.equal(diagnostics.hasPaymentLinkMetadata, true);
  assert.equal(diagnostics.hasPaymentExtendedMetadata, true);
  assert.equal(diagnostics.providerParamsPresent, true);
  assert.equal(diagnostics.providerParamsParsed, true);
  assert.equal(diagnostics.messageParamsPresent, true);
  assert.equal(diagnostics.messageParamsParsed, true);
  assert.equal(diagnostics.urlFieldCount, 4);
  assert.equal(
    JSON.stringify(diagnostics).includes('chat.whatsapp.com'),
    false,
    'o diagnóstico não pode expor os endereços encontrados',
  );
});

test('extrai metadados de pagamento dentro de linkPreviewMetadata e ignora JSON inválido', () => {
  const nested = {
    extendedTextMessage: {
      text: 'Link de pagamento',
      linkPreviewMetadata: {
        paymentLinkMetadata: {
          provider: {
            paramsJson: JSON.stringify({
              checkout: {
                payment_url: 'https://chat.whatsapp.com/NestedInvite123456',
              },
            }),
          },
        },
      },
    },
  };
  assert.match(
    extractMessageTextForLinkDetection(nested),
    /chat\.whatsapp\.com\/NestedInvite123456/,
  );

  const malformed = {
    extendedTextMessage: {
      paymentLinkMetadata: {
        provider: { paramsJson: '{not-json' },
      },
    },
  };
  assert.equal(extractMessageTextForLinkDetection(malformed), '');
  const diagnostics = getPaymentLinkMetadataDiagnostics(malformed);
  assert.equal(diagnostics.providerParamsPresent, true);
  assert.equal(diagnostics.providerParamsParsed, false);
  assert.equal(diagnostics.urlFieldCount, 0);
});


test('analisa metadados e convites que estão nos envelopes externos da mensagem', () => {
  const outerInvite = {
    ephemeralMessage: {
      message: {
        extendedTextMessage: {
          text: 'Texto dentro do envelope',
        },
      },
    },
    paymentLinkMetadata: {
      provider: {
        paramsJson: JSON.stringify({
          originalUrl: 'https://chat.whatsapp.com/OuterPaymentInvite123456',
        }),
      },
    },
  };

  const extracted = extractMessageTextForLinkDetection(outerInvite);
  assert.match(extracted, /Texto dentro do envelope/);
  assert.equal(extracted.includes('chat.whatsapp.com/OuterPaymentInvite123456'), true);

  const diagnostics = getPaymentLinkMetadataDiagnostics(outerInvite);
  assert.equal(diagnostics.hasPaymentLinkMetadata, true);
  assert.equal(diagnostics.providerParamsPresent, true);
  assert.equal(diagnostics.providerParamsParsed, true);

  const wrappedNativeInvite = {
    ephemeralMessage: {
      message: { conversation: 'Convite enviado' },
    },
    groupInviteMessage: {
      inviteCode: 'OuterNativeInvite123456',
      groupJid: OTHER,
    },
  };
  assert.equal(hasNativeGroupInviteMessage(wrappedNativeInvite, CURRENT), true);

  const wrappedMention = {
    ephemeralMessage: {
      message: { conversation: 'Veja o grupo' },
    },
    contextInfo: {
      groupMentions: [{ groupJid: OTHER, groupSubject: 'Grupo externo' }],
    },
  };
  assert.deepEqual(extrairGruposMencionadosExternos(wrappedMention, CURRENT), [OTHER]);
});
