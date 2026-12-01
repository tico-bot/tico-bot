'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const quiz = require('./quiz');
const {
  LETRAS_QUIZ,
  normalizar,
  formatarOpcao,
  familiaPergunta,
  gerarOpcoesQuiz,
} = require('./quiz.options');

const bancoTikTok = new Set(quiz.perguntasQuizTikTok);
const bancoModa = new Set(quiz.perguntasQuizModa);

function bancoDaPergunta(pergunta) {
  if (bancoTikTok.has(pergunta)) return quiz.perguntasQuizTikTok;
  if (bancoModa.has(pergunta)) return quiz.perguntasQuizModa;
  return quiz.perguntasQuiz;
}

test('cada pergunta dos três bancos recebe quatro alternativas únicas com uma resposta certa', () => {
  assert.deepEqual(LETRAS_QUIZ, ['A', 'B', 'C', 'D']);

  for (const pergunta of quiz.BANCO_COMPLETO_QUIZ) {
    const opcoes = gerarOpcoesQuiz(
      pergunta,
      bancoDaPergunta(pergunta),
      quiz.BANCO_COMPLETO_QUIZ,
      alternativa => quiz.respostaCorresponde(alternativa, pergunta.r, pergunta.aliases || [])
    );

    assert.equal(opcoes.opcoes.length, 4, pergunta.p);
    assert.deepEqual(opcoes.opcoes.map(opcao => opcao.letra), LETRAS_QUIZ, pergunta.p);
    assert.equal(new Set(opcoes.opcoes.map(opcao => normalizar(opcao.texto))).size, 4, pergunta.p);

    const correta = opcoes.opcoes.filter(opcao =>
      opcao.letra === opcoes.respostaCorreta && normalizar(opcao.texto) === normalizar(opcoes.textoCorreto)
    );
    assert.equal(correta.length, 1, pergunta.p);

    for (const opcao of opcoes.opcoes) {
      if (opcao.letra === opcoes.respostaCorreta) continue;
      assert.equal(
        quiz.respostaCorresponde(opcao.texto, pergunta.r, pergunta.aliases || []),
        false,
        pergunta.p + ' tem um distrator que também seria aceite como resposta certa: ' + opcao.texto
      );
    }
  }
});

test('a família da pergunta orienta a escolha de distratores do mesmo tipo', () => {
  assert.equal(familiaPergunta({ p: 'Em que ano começou a Segunda Guerra Mundial?', d: 'História' }), 'ano');
  assert.equal(familiaPergunta({ p: 'Qual clube venceu o campeonato?', d: 'Futebol' }), 'equipe');
  assert.equal(familiaPergunta({ p: 'Qual seleção venceu a Copa do Mundo?', d: 'Futebol' }), 'selecao');
  assert.equal(familiaPergunta({ p: 'Qual é a capital do Canadá?', d: 'Geografia' }), 'cidade');
  assert.equal(familiaPergunta({ p: 'Qual é a derivada de tan(x)?', d: 'Cálculo' }), 'matematica');
});

test('formata respostas matemáticas sem transformar preposições e variáveis em maiúsculas', () => {
  assert.equal(formatarOpcao('secante ao quadrado de x'), 'Secante ao Quadrado de x');
  assert.equal(formatarOpcao('dna'), 'DNA');
  assert.equal(formatarOpcao('h2o'), 'H₂O');
  assert.equal(formatarOpcao('sao paulo'), 'Sao Paulo');
});

test('a correção aceita a letra escolhida ou o texto da alternativa exibida', () => {
  const estado = {
    r: 'Cristiano Ronaldo',
    aliases: ['CR7'],
    respostaCorreta: 'C',
    opcoes: [
      { letra: 'A', texto: 'Messi' },
      { letra: 'B', texto: 'Neymar' },
      { letra: 'C', texto: 'Cristiano Ronaldo' },
      { letra: 'D', texto: 'Mbappé' },
    ],
  };

  assert.equal(quiz.respostaQuizCorreta(estado, 'C'), true);
  assert.equal(quiz.respostaQuizCorreta(estado, 'c)'), true);
  assert.equal(quiz.respostaQuizCorreta(estado, 'A'), false);
  assert.equal(quiz.respostaQuizCorreta(estado, 'CR7'), true);
  assert.equal(quiz.respostaQuizCorreta(estado, 'cristiano ronaldo'), true);
  assert.equal(quiz.respostaQuizCorreta(estado, 'Messi'), false);
  assert.equal(quiz.respostaQuizCorreta(estado, 'Neymar'), false);

  const agua = {
    r: 'h2o',
    aliases: [],
    respostaCorreta: 'B',
    opcoes: [
      { letra: 'A', texto: 'CO₂' },
      { letra: 'B', texto: 'H₂O' },
      { letra: 'C', texto: 'O₂' },
      { letra: 'D', texto: 'H₂' },
    ],
  };
  assert.equal(quiz.respostaQuizCorreta(agua, 'H₂O'), true);
  assert.equal(quiz.respostaQuizCorreta(agua, 'h2o'), true);
  assert.equal(quiz.respostaQuizCorreta(agua, 'CO2'), false);
});
