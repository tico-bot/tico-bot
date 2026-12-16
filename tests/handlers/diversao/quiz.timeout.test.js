'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mensagemQuizTempoEsgotado } = require('../../../src/handlers/diversao/quiz');

test('ao esgotar o tempo, o Tico revela a alternativa correta em um cartão', () => {
  const mensagem = mensagemQuizTempoEsgotado('Jogador', {
    respostaCorreta: 'C',
    textoCorreto: 'Santos',
  });

  assert.match(mensagem, /^┏━ ⏰ TEMPO ESGOTADO ━┓/);
  assert.doesNotMatch(mensagem, /🔥 Tico 🔥/);
  assert.match(mensagem, /TEMPO ESGOTADO/);
  assert.match(mensagem, /Resposta correta: \*C\) Santos\*/);
});
