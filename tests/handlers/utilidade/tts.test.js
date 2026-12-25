'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  unwrapQuotedMessage,
  extractQuotedText,
  resolveTtsText,
  TTS_COOLDOWN_MS,
  adquirirTtsCooldown,
  liberarTtsCooldown,
  limparTtsCooldowns,
} = require('../../../src/handlers/utilidade/tts');

test('extrai texto de mensagem citada simples ou estendida', () => {
  assert.equal(extractQuotedText({
    extendedTextMessage: {
      contextInfo: { quotedMessage: { conversation: ' Olá do grupo ' } },
    },
  }), 'Olá do grupo');

  assert.equal(extractQuotedText({
    extendedTextMessage: {
      contextInfo: { quotedMessage: { extendedTextMessage: { text: 'Mensagem citada' } } },
    },
  }), 'Mensagem citada');
});

test('desembrulha mensagem efémera antes de extrair o texto citado', () => {
  assert.deepEqual(unwrapQuotedMessage({
    ephemeralMessage: {
      message: { conversation: 'Texto protegido pelo envelope efémero' },
    },
  }), { conversation: 'Texto protegido pelo envelope efémero' });
});

test('prioriza o texto informado e usa a mensagem citada como alternativa', () => {
  const content = {
    extendedTextMessage: {
      contextInfo: { quotedMessage: { conversation: 'Texto citado' } },
    },
  };
  assert.equal(resolveTtsText('Texto direto', content), 'Texto direto');
  assert.equal(resolveTtsText('', content), 'Texto citado');
  assert.equal(resolveTtsText('  ', {}), '');
});

test('não trata legenda de imagem, áudio ou vídeo como texto citado', () => {
  assert.equal(extractQuotedText({
    extendedTextMessage: {
      contextInfo: { quotedMessage: { imageMessage: { caption: 'Legenda' } } },
    },
  }), '');
});

test('limita cada remetente por conversa e libera após falha ou expiração', () => {
  const msg = {
    key: {
      remoteJid: '12345-67890@g.us',
      participant: '5511999999999@s.whatsapp.net',
    },
  };

  limparTtsCooldowns();
  const primeira = adquirirTtsCooldown(msg, msg.key.remoteJid, 1000);
  assert.equal(primeira.allowed, true);
  assert.equal(adquirirTtsCooldown(msg, msg.key.remoteJid, 1001).allowed, false);
  assert.equal(adquirirTtsCooldown(msg, msg.key.remoteJid, 1000 + TTS_COOLDOWN_MS + 1).allowed, true);

  const outraConversa = adquirirTtsCooldown(msg, '98765-43210@g.us', 2000);
  assert.equal(outraConversa.allowed, true);
  assert.equal(liberarTtsCooldown(outraConversa.keys), true);
  assert.equal(adquirirTtsCooldown(msg, '98765-43210@g.us', 2001).allowed, true);
  limparTtsCooldowns();
});
