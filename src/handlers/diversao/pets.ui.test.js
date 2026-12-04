'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { formatarMensagemPet, resolverBolaCaptura } = require('./pets');
const { ITENS_LOJA } = require('../../config/economia');
const { resolverItemKey } = require('./economia/_shared');
const { montarCartaoTico } = require('./tico-ui');
const { decorarMenuTico } = require('../menus/helpers');

test('usa nomes próprios para as três esferas de captura e mantém as chaves de inventário', () => {
  assert.equal(ITENS_LOJA.pokebola.nome, 'Esfera Íris');
  assert.equal(ITENS_LOJA.superbola.nome, 'Esfera Aurora');
  assert.equal(ITENS_LOJA.ultrabola.nome, 'Esfera Eclipse');
  assert.equal(resolverItemKey('Esfera Íris'), 'pokebola');
  assert.equal(resolverItemKey('Esfera Aurora'), 'superbola');
  assert.equal(resolverItemKey('Esfera Eclipse'), 'ultrabola');
});

test('aceita os nomes próprios das esferas e mantém os aliases antigos de captura', () => {
  assert.equal(resolverBolaCaptura('Íris'), 'pokebola');
  assert.equal(resolverBolaCaptura('Esfera Íris'), 'pokebola');
  assert.equal(resolverBolaCaptura('Aurora'), 'superbola');
  assert.equal(resolverBolaCaptura('Esfera Aurora'), 'superbola');
  assert.equal(resolverBolaCaptura('Eclipse'), 'ultrabola');
  assert.equal(resolverBolaCaptura('Esfera Eclipse'), 'ultrabola');
  assert.equal(resolverBolaCaptura('pokebola'), 'pokebola');
  assert.equal(resolverBolaCaptura('superbola'), 'superbola');
  assert.equal(resolverBolaCaptura('ultrabola'), 'ultrabola');
});

test('adiciona um título Tico às respostas curtas de erro', () => {
  const texto = formatarMensagemPet('⚠️ Você não tem treinamento para recolher.');
  assert.equal(texto, '⚠️ *ATENÇÃO*\n\n⚠️ Você não tem treinamento para recolher.');
  assert.equal(montarCartaoTico(texto), texto);
});

test('mantém títulos específicos sem acrescentar outro cabeçalho', () => {
  const texto = '🎉 *TREINAMENTO RECOLHIDO!*\n\nExperiência recebida: *+50 XP*';
  assert.equal(formatarMensagemPet(texto), texto);
  assert.equal(montarCartaoTico(texto), texto);
});

test('não confunde um nome em negrito com o título da mensagem', () => {
  const texto = formatarMensagemPet('⚠️ *Lula* está sem energia para brincar.');
  assert.match(texto, /^⚠️ \*ATENÇÃO\*/u);
  assert.match(texto, /\*Lula\* está sem energia/u);
});

test('o menu recebe título próprio e preserva as secções do Tico', () => {
  const corpo = [
    '🎯 *CAPTURA & COLEÇÃO*',
    '  ▸ !capturapet — capturar um personagem',
    '',
    '📈 *EVOLUÇÃO & TREINAMENTO*',
    '  ▸ !enviartreino <número> — iniciar treinamento',
  ].join('\n');
  const menu = decorarMenuTico(corpo, '🐾 TICO PETS');
  const resultado = montarCartaoTico(menu);
  assert.match(resultado, /^🐾 \*TICO PETS\*/u);
  assert.match(resultado, /\*CAPTURA & COLEÇÃO\*/u);
  assert.match(resultado, /\*EVOLUÇÃO & TREINAMENTO\*/u);
  assert.match(resultado, /!capturapet/u);
  assert.doesNotMatch(resultado, /MENSAGEM DO TICO|TICO BOT/u);
});
