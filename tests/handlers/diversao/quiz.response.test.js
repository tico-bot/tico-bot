'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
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

  assert.match(juntarContinuacoesVisuais(mensagem), /^┏━ 🏆 RESPOSTA CERTA! ━┓/);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagem), /🔥 Tico 🔥/);
  assert.match(juntarContinuacoesVisuais(mensagem), /RESPOSTA CERTA!/);
  assert.match(juntarContinuacoesVisuais(mensagem), /Boa, \*Jogador\*! Você acertou em cheio/);
  assert.match(juntarContinuacoesVisuais(mensagem), /\*Resposta:\* B\) \*Brasil\*/);
  assert.match(juntarContinuacoesVisuais(mensagem), /PONTUAÇÃO/);
  assert.match(juntarContinuacoesVisuais(mensagem), /\+10 pontos nesta rodada/);
  assert.match(juntarContinuacoesVisuais(mensagem), /Total acumulado: \*120 pts\*/);
  assert.match(juntarContinuacoesVisuais(mensagem), /RECOMPENSA/);
  assert.match(juntarContinuacoesVisuais(mensagem), /\+450 Pratas/);
  assert.match(juntarContinuacoesVisuais(mensagem), /Saldo atualizado: \*2.450 Pratas\*/);
  assert.match(juntarContinuacoesVisuais(mensagem), /\*Meta diária:\* 2\/3 acertos/);
});

test('a mensagem de acerto destaca quando o bônus diário é concedido', () => {
  const mensagem = mensagemQuizAcerto('Jogador', state, {
    pontos: 130,
    recompensa: 450,
    saldo: 3000,
    incentivoDiario: { acertos: 3, meta: 3, bonusConcedido: true },
  });

  assert.match(juntarContinuacoesVisuais(mensagem), /META CONCLUÍDA/);
  assert.match(juntarContinuacoesVisuais(mensagem), /\+500 Pratas/);
  assert.match(juntarContinuacoesVisuais(mensagem), /terceiro acerto do dia/);
});

test('a mensagem não oferece novamente um bônus diário já resgatado', () => {
  const mensagem = mensagemQuizAcerto('Jogador', state, {
    pontos: 140,
    recompensa: 450,
    saldo: 3450,
    incentivoDiario: { acertos: 4, meta: 3, bonusConcedido: false },
  });

  assert.match(juntarContinuacoesVisuais(mensagem), /meta de 3 acertos já concluída/);
  assert.match(juntarContinuacoesVisuais(mensagem), /recompensa resgatada hoje/);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagem), /Faltam 0 para ganhar/);
});

test('a mensagem de erro incentiva o jogador sem revelar a resposta correta', () => {
  const mensagem = mensagemQuizErro('Jogador');

  assert.match(juntarContinuacoesVisuais(mensagem), /^┏━ 📝 QUASE LÁ! ━┓/);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagem), /🔥 Tico 🔥/);
  assert.match(juntarContinuacoesVisuais(mensagem), /QUASE LÁ!/);
  assert.match(juntarContinuacoesVisuais(mensagem), /Dessa vez não foi, \*Jogador\*!/);
  assert.match(juntarContinuacoesVisuais(mensagem), /Continue tentando para conquistar pontos e Pratas/);
  assert.match(juntarContinuacoesVisuais(mensagem), /O próximo desafio pode ser seu/);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagem), /RESPOSTA CORRETA/);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagem), /Brasil/);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagem), /B\)/);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagem), /\+10 pontos/);
});
