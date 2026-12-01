'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CABECALHO_PESCA, DIVISOR_PESCA, montarCartaoPesca } = require('./pesca.ui');

test('monta todos os cartões de pesca com a identidade visual do Tico', () => {
  const resultado = montarCartaoPesca('🎣 *PESCARIA REALIZADA*\n\nVocê encontrou um peixe.');

  assert.ok(resultado.startsWith(CABECALHO_PESCA));
  assert.ok(resultado.includes('🎣 *PESCARIA REALIZADA*'));
  assert.ok(resultado.endsWith(DIVISOR_PESCA));
});

test('remove apenas divisores antigos no final e preserva separadores internos', () => {
  const resultado = montarCartaoPesca(
    '🎣 *INVENTÁRIO*\n━━━━━━━━━━━━━━━━\n🐟 Peixe × 2\n━━━━━━━━━━━━━━━━\n'
  );

  assert.ok(resultado.includes('━━━━━━━━━━━━━━━━\n🐟 Peixe × 2'));
  assert.ok(resultado.endsWith(DIVISOR_PESCA));
  assert.equal(resultado.split(DIVISOR_PESCA).length - 1, 1);
});

test('a formatação é idempotente e não duplica o cabeçalho', () => {
  const primeira = montarCartaoPesca('✅ *COMPRA REALIZADA*');
  assert.equal(montarCartaoPesca(primeira), primeira);
  assert.equal(primeira.split(CABECALHO_PESCA).length - 1, 1);
});

test('trata respostas vazias sem gerar um cartão quebrado', () => {
  const resultado = montarCartaoPesca('  ');
  assert.ok(resultado.includes('🎣 *Tico Pesca*'));
  assert.ok(resultado.endsWith(DIVISOR_PESCA));
});
