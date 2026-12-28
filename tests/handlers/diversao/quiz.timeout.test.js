'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const { mensagemQuizTempoEsgotado } = require('../../../src/handlers/diversao/quiz');

test('ao esgotar o tempo, o Tico revela a alternativa correta em um cartão', () => {
  const mensagem = mensagemQuizTempoEsgotado('Jogador', {
    respostaCorreta: 'C',
    textoCorreto: 'Santos',
  });

  assert.match(juntarContinuacoesVisuais(mensagem), /^┏━ ⏰ TEMPO ESGOTADO ━┓/);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagem), /🔥 Tico 🔥/);
  assert.match(juntarContinuacoesVisuais(mensagem), /TEMPO ESGOTADO/);
  assert.match(juntarContinuacoesVisuais(mensagem), /Resposta correta: \*C\) Santos\*/);
});
