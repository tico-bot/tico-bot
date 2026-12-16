'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  mensagemQuizAcerto,
  mensagemQuizErro,
  montarCartaoQuiz,
} = require('../../../src/handlers/diversao/quiz');

const state = {
  respostaCorreta: 'B',
  textoCorreto: 'Brasil',
};

test('cartões auxiliares do Quiz usam cabeçalhos de uma só linha', () => {
  const pontuacao = montarCartaoQuiz('PONTUAÇÃO DE QUIZ', ['Pontos acumulados: 20'], '😴');
  const ranking = montarCartaoQuiz('RANKING DE QUIZ — ESTE GRUPO', ['Nenhum ponto registrado'], '🏆');

  assert.ok(pontuacao.startsWith('┏━ 😴 PONTUAÇÃO DE QUIZ ━┓'));
  assert.ok(ranking.startsWith('┏━ 🏆 RANKING DE QUIZ — ESTE GRUPO ━┓'));
});

test('a mensagem de acerto usa o cartão compacto e destaca pontos e recompensa', () => {
  const mensagem = mensagemQuizAcerto('Jogador', state, {
    pontos: 120,
    recompensa: 450,
    saldo: 2450,
    incentivoDiario: { acertos: 2, meta: 3, bonusConcedido: false },
  });

  assert.match(mensagem, /^┏━ 🏆 RESPOSTA CERTA! ━┓/);
  assert.doesNotMatch(mensagem, /🔥 Tico 🔥/);
  assert.match(mensagem, /RESPOSTA CERTA!/);
  assert.match(mensagem, /Boa, \*Jogador\*! Você acertou em cheio/);
  assert.match(mensagem, /\*Resposta:\* B\) \*Brasil\*/);
  assert.match(mensagem, /PONTUAÇÃO/);
  assert.match(mensagem, /\+10 pontos nesta rodada/);
  assert.match(mensagem, /Total acumulado: \*120 pts\*/);
  assert.match(mensagem, /RECOMPENSA/);
  assert.match(mensagem, /\+450 Pratas/);
  assert.match(mensagem, /Saldo atualizado: \*2.450 Pratas\*/);
  assert.match(mensagem, /\*Meta diária:\* 2\/3 acertos/);
});

test('a mensagem de acerto destaca quando o bônus diário é concedido', () => {
  const mensagem = mensagemQuizAcerto('Jogador', state, {
    pontos: 130,
    recompensa: 450,
    saldo: 3000,
    incentivoDiario: { acertos: 3, meta: 3, bonusConcedido: true },
  });

  assert.match(mensagem, /META CONCLUÍDA/);
  assert.match(mensagem, /\+500 Pratas/);
  assert.match(mensagem, /terceiro acerto do dia/);
});

test('a mensagem não oferece novamente um bônus diário já resgatado', () => {
  const mensagem = mensagemQuizAcerto('Jogador', state, {
    pontos: 140,
    recompensa: 450,
    saldo: 3450,
    incentivoDiario: { acertos: 4, meta: 3, bonusConcedido: false },
  });

  assert.match(mensagem, /meta de 3 acertos já concluída/);
  assert.match(mensagem, /recompensa resgatada hoje/);
  assert.doesNotMatch(mensagem, /Faltam 0 para ganhar/);
});

test('a mensagem de erro incentiva o jogador sem revelar a resposta correta', () => {
  const mensagem = mensagemQuizErro('Jogador');

  assert.match(mensagem, /^┏━ 📝 QUASE LÁ! ━┓/);
  assert.doesNotMatch(mensagem, /🔥 Tico 🔥/);
  assert.match(mensagem, /QUASE LÁ!/);
  assert.match(mensagem, /Dessa vez não foi, \*Jogador\*!/);
  assert.match(mensagem, /Continue tentando para conquistar pontos e Pratas/);
  assert.match(mensagem, /O próximo desafio pode ser seu/);
  assert.doesNotMatch(mensagem, /RESPOSTA CORRETA/);
  assert.doesNotMatch(mensagem, /Brasil/);
  assert.doesNotMatch(mensagem, /B\)/);
  assert.doesNotMatch(mensagem, /\+10 pontos/);
});
