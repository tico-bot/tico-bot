'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../../helpers/texto-formatado');
const stringWidth = require('string-width');

const {
  formatarCartaoCriatura,
  formatarMensagemCriatura,
  formatarFeedbackCriatura,
  formatarFichaCriatura,
  textoSeguro,
} = require('../../../../src/handlers/diversao/tico-creatures/mensagens');
const { montarCartaoTico } = require('../../../../src/handlers/diversao/tico-ui');
const { jaEstaFormatada, formatarMensagemGeral } = require('../../../../src/utils/mensagens');

test('usa o cabeçalho compacto e a largura alinhada do cartão Tico', () => {
  const texto = formatarMensagemCriatura('⚠️ Não foi possível localizar essa criatura.');
  const linhas = texto.split(/\r?\n/u);

  assert.equal(linhas[0], '┏━ ⚠️ ATENÇÃO ━┓');
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  assert.ok(juntarContinuacoesVisuais(texto).includes('Não foi possível localizar essa criatura.'));
  assert.ok(jaEstaFormatada(texto));
});

test('preserva um título explícito da operação e as instruções do corpo', () => {
  const texto = formatarMensagemCriatura([
    '🌿 *UMA CRIATURA SURGIU!* 🌿',
    '',
    '*Cendril* — Comum',
    'Use *!sintonizar* para iniciar a captura.',
  ].join('\n'));

  assert.equal(texto.split(/\r?\n/u)[0], '┏━ 🌿 UMA CRIATURA SURGIU! 🌿 ━┓');
  assert.match(juntarContinuacoesVisuais(texto), /Cendril/u);
  assert.match(juntarContinuacoesVisuais(texto), /!sintonizar/u);
  assert.equal(montarCartaoTico(texto), texto);
});

test('cria cartão estruturado com o ornamento oficial do Tico', () => {
  const texto = formatarCartaoCriatura('⚔️ RESUMO DA BATALHA', [
    '*Vencedor:* Explorador A',
    '',
    'Próximo turno disponível.',
  ]);

  assert.match(juntarContinuacoesVisuais(texto), /^┏━ ⚔️ RESUMO DA BATALHA ━┓/u);
  assert.match(juntarContinuacoesVisuais(texto), /┋• \*Vencedor:\*/u);
  assert.match(juntarContinuacoesVisuais(texto), /Próximo turno disponível/u);
  assert.equal(stringWidth(texto.split(/\r?\n/u)[0]), stringWidth(texto.split(/\r?\n/u).at(-1)));
});

test('formata a ficha sem incluir campos ausentes', () => {
  const texto = formatarFichaCriatura({
    nome: 'Cendril',
    especie: 'Cendril',
    afinidade: 'Chama',
    raridade: 'Comum',
    nivel: 10,
    xp: 558,
    vigor: 50,
    ataque: 65,
    defesa: 40,
    agilidade: 45,
  });

  assert.match(juntarContinuacoesVisuais(texto), /^┏━ 📖 FICHA DA CRIATURA ━┓/u);
  assert.match(juntarContinuacoesVisuais(texto), /Cendril/u);
  assert.match(juntarContinuacoesVisuais(texto), /558 XP/u);
  assert.match(juntarContinuacoesVisuais(texto), /Agilidade/u);
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /undefined|null/u);
});

test('limpa caracteres de controlo e marcadores de formatação de dados dinâmicos', () => {
  assert.equal(textoSeguro('Nome\n*com* marcadores\u0000', 80), 'Nome com marcadores');
});

test('formata feedback por tipo sem acrescentar uma moldura duplicada', () => {
  for (const tipo of ['sucesso', 'erro', 'aviso', 'info']) {
    const texto = formatarFeedbackCriatura('Operação registada.', tipo);
    assert.ok(jaEstaFormatada(texto));
    assert.equal(formatarMensagemGeral(texto), texto);
  }
});
