'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CABECALHO_TICO,
  DIVISOR_TICO,
  montarCartaoTico,
  enviarMensagemTico,
} = require('./tico-ui');

test('monta cartões com cabeçalho e divisor oficiais do Tico', () => {
  const texto = montarCartaoTico('🏦 *BANCO*\n\nSaldo disponível: *500*');

  assert.ok(texto.startsWith(CABECALHO_TICO));
  assert.ok(texto.includes('🏦 *BANCO*'));
  assert.ok(texto.endsWith(DIVISOR_TICO));
});

test('preserva divisores internos e remove apenas o acabamento antigo no final', () => {
  const texto = montarCartaoTico(
    '🎰 *APOSTA*\n━━━━━━━━━━━━━━━━\n💰 Saldo: *100*\n━━━━━━━━━━━━━━━━\n'
  );

  assert.ok(texto.includes('━━━━━━━━━━━━━━━━\n💰 Saldo: *100*'));
  assert.ok(texto.endsWith(DIVISOR_TICO));
  assert.equal(texto.split(DIVISOR_TICO).length - 1, 1);
});

test('a formatação é idempotente e não duplica o cabeçalho', () => {
  const primeira = montarCartaoTico('✅ *DEPÓSITO REALIZADO*');
  assert.equal(montarCartaoTico(primeira), primeira);
  assert.equal(primeira.split(CABECALHO_TICO).length - 1, 1);
});

test('uma mensagem vazia ainda recebe um cartão válido', () => {
  const texto = montarCartaoTico('  ');
  assert.ok(texto.includes('✨ *Tico*'));
  assert.ok(texto.endsWith(DIVISOR_TICO));
});

test('enviarMensagemTico preserva edit, mentions e quoted ao formatar o texto', async () => {
  let chamada;
  const sock = {
    async sendMessage(...args) {
      chamada = args;
      return { key: { id: 'message-1' } };
    },
  };
  const payload = {
    text: '🎰 *RESULTADO*\nVocê ganhou!',
    edit: { id: 'message-original' },
    mentions: ['5511999999999@s.whatsapp.net'],
  };
  const opcoes = { quoted: { key: { id: 'quoted-1' } } };

  const retorno = await enviarMensagemTico(sock, 'grupo@g.us', payload, opcoes);

  assert.ok(chamada[1].text.startsWith(CABECALHO_TICO));
  assert.deepEqual(chamada[1].edit, payload.edit);
  assert.deepEqual(chamada[1].mentions, payload.mentions);
  assert.equal(chamada[2], opcoes);
  assert.deepEqual(retorno, { key: { id: 'message-1' } });
  assert.equal(payload.text, '🎰 *RESULTADO*\nVocê ganhou!');
});

test('conteúdos sem texto são encaminhados sem alteração', async () => {
  let chamada;
  const sock = {
    async sendMessage(...args) {
      chamada = args;
      return true;
    },
  };
  const payload = { image: { url: 'https://example.invalid/image.png' }, caption: 'imagem' };

  await enviarMensagemTico(sock, 'grupo@g.us', payload, {});

  assert.deepEqual(chamada[1], payload);
});
