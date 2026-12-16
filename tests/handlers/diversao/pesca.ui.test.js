'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CABECALHO_PESCA,
  DIVISOR_PESCA,
  montarCartaoPesca,
} = require('../../../src/handlers/diversao/pesca.ui');

test('respostas de pesca mantêm o título específico sem o cabeçalho repetitivo', () => {
  const resultado = montarCartaoPesca('🎣 *PESCARIA REALIZADA*\n\nVocê encontrou um peixe.');

  assert.doesNotMatch(resultado, /🔥\s*Tico\s*🔥|MENSAGEM DO TICO/u);
  assert.ok(resultado.includes('🎣 *PESCARIA REALIZADA*'));
  assert.doesNotMatch(resultado, new RegExp(DIVISOR_PESCA));
  assert.doesNotMatch(resultado, /╰━━━━━━━━.*TICO BOT.*╯/u);
  assert.notEqual(resultado.trimEnd().split(/\r?\n/u).at(-1), DIVISOR_PESCA);
  assert.doesNotMatch(resultado, /┏━━〔|┃ /u);
});

test('remove divisores antigos e preserva o conteúdo da pesca', () => {
  const resultado = montarCartaoPesca(
    '🎣 *INVENTÁRIO*\n━━━━━━━━━━━━━━━━\n🐟 Peixe × 2\n━━━━━━━━━━━━━━━━\n'
  );

  assert.ok(resultado.includes('🐟 Peixe × 2'));
  assert.doesNotMatch(resultado, /╰━━━━━━━━.*TICO BOT.*╯/u);
  assert.notEqual(resultado.trimEnd().split(/\r?\n/u).at(-1), DIVISOR_PESCA);
  assert.doesNotMatch(resultado, /┏━━〔|┃ /u);
});

test('a formatação é idempotente e não duplica o cabeçalho', () => {
  const primeira = montarCartaoPesca('✅ *COMPRA REALIZADA*');
  assert.equal(montarCartaoPesca(primeira), primeira);
  assert.equal(primeira.split(CABECALHO_PESCA).length - 1, 0);
});

test('trata respostas vazias sem gerar um cartão quebrado', () => {
  const resultado = montarCartaoPesca('  ');
  assert.ok(resultado.includes('🎣 *PESCA DO TICO*'));
  assert.doesNotMatch(resultado, /╰━━━━━━━━.*TICO BOT.*╯/u);
  assert.notEqual(resultado.trimEnd().split(/\r?\n/u).at(-1), DIVISOR_PESCA);
});
