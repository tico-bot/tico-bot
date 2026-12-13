'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizarTextoParaDeteccaoLinks,
  extrairGruposMencionadosExternos,
  hasNativeGroupInviteMessage,
} = require('./anti-link-message');

const CURRENT = '120363000000000000@g.us';
const OTHER = '120363999999999999@g.us';

test('remove formatação invisível apenas da cópia para análise de URLs', () => {
  assert.equal(
    normalizarTextoParaDeteccaoLinks('https://site\u200B-malicioso.example/\u2060oferta'),
    'https://site-malicioso.example/oferta',
  );
  assert.equal(normalizarTextoParaDeteccaoLinks('mensagem normal'), 'mensagem normal');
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

test('reconhece convite nativo mesmo dentro de mensagem temporária', () => {
  assert.equal(hasNativeGroupInviteMessage({
    ephemeralMessage: { message: { groupInviteMessage: { inviteCode: 'AbCdEf123456' } } },
  }), true);
  assert.equal(hasNativeGroupInviteMessage({ groupInviteMessage: { inviteCode: 'curto' } }), false);
  assert.equal(hasNativeGroupInviteMessage({ conversation: 'texto comum' }), false);
});
