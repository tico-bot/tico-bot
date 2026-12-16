'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { formatarMensagemPet, resolverBolaCaptura } = require('../../../src/handlers/diversao/pets');
const { ITENS_LOJA } = require('../../../src/config/economia');
const { resolverItemKey } = require('../../../src/handlers/diversao/economia/_shared');
const { montarCartaoTico } = require('../../../src/handlers/diversao/tico-ui');
const { decorarMenuTico } = require('../../../src/handlers/menus/helpers');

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

test('respostas curtas de erro recebem cabeçalho compacto e alinhado', () => {
  const texto = formatarMensagemPet('⚠️ Você não tem treinamento para recolher.');
  const linhas = texto.split(/\r?\n/u);
  const stringWidth = require('string-width');

  assert.equal(linhas[0], '┏━ ⚠️ ATENÇÃO ━┓');
  assert.ok(linhas.some(linha => linha.includes('Você não tem treinamento para recolher.')));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  assert.doesNotMatch(linhas[0], /𖦹|⭒/u);
  assert.ok(texto.includes('┋• ⚠️ Você não tem treinamento para recolher.'));
});

test('mantém o título específico da operação dentro do cabeçalho compacto', () => {
  const texto = '🎉 *TREINAMENTO RECOLHIDO!*\n\nExperiência recebida: *+50 XP*';
  const formatado = formatarMensagemPet(texto);
  const linhas = formatado.split(/\r?\n/u);
  const stringWidth = require('string-width');

  assert.equal(linhas[0], '┏━ 🎉 TREINAMENTO RECOLHIDO! ━┓');
  assert.ok(formatado.includes('Experiência recebida: *+50 XP*'));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  assert.equal(montarCartaoTico(formatado), formatado);
});

test('não confunde um nome em negrito com o título da mensagem', () => {
  const texto = formatarMensagemPet('⚠️ *Lula* está sem energia para brincar.');
  assert.match(texto, /^┏━ ⚠️ ATENÇÃO ━┓/u);
  assert.match(texto, /Lula\* está sem energia/u);
});

test('anúncios de spawn mantêm cabeçalho compacto para todas as raridades', () => {
  const aberturas = [
    '🌿 *UM PERSONAGEM APARECEU!* 🌿',
    '🌟 *UM PERSONAGEM RARO SURGIU DAS SOMBRAS!* 🌟',
    '💎 *UM PERSONAGEM ULTRA-RARO EMERGIU!* 💎',
    '👑 *UM PERSONAGEM LENDÁRIO DESCEU DOS CÉUS!* 👑',
  ];

  for (const abertura of aberturas) {
    const texto = formatarMensagemPet(
      abertura + '\n\n*Lula* ⭐ (COMUM)\n\n⚡ Digite *!capturapet* para tentar capturar!\n⏳ Vai embora em *1 hora*.'
    );
    const linhas = texto.split(/\r?\n/u);

    assert.match(linhas[0], /^┏━ .+ PERSONAGEM .+ ━┓$/u);
    assert.match(texto, /!capturapet/u);
    assert.match(texto, /Vai embora em \*1 hora\*/u);
    assert.equal(require('string-width')(linhas[0]), require('string-width')(linhas.at(-1)));
  }
});

test('o texto da captura interactiva também usa o cabeçalho compacto', () => {
  const texto = formatarMensagemPet([
    '🌿 *UM PERSONAGEM APARECEU NO GRUPO!*',
    '',
    '🐾 *Personagem:* Lula',
    '⭐ *Raridade:* LENDÁRIO',
    '',
    '🎯 *CHANCE DE CAPTURA*',
    'Esfera Íris: +10 pontos percentuais.',
    '📲 Escolhe uma opção abaixo.',
  ].join('\n'));

  assert.match(texto, /^┏━ 🌿 UM PERSONAGEM APARECEU NO GRUPO! ━┓/u);
  assert.match(texto, /Personagem:\* Lula/u);
  assert.match(texto, /CHANCE DE CAPTURA/u);
  assert.match(texto, /Escolhe uma opção abaixo/u);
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
