'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizarTextoParaDeteccaoLinks,
  extractMessageTextForLinkDetection,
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
