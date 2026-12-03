'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { formatarMensagemPet } = require('./pets');
const { montarCartaoTico } = require('./tico-ui');
const { decorarMenuTico } = require('../menus/helpers');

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
