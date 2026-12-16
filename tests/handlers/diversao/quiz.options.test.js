'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const quiz = require('../../../src/handlers/diversao/quiz');
const {
  LETRAS_QUIZ,
  normalizar,
  formatarOpcao,
  familiaPergunta,
  classificarFormatoResposta,
  gerarOpcoesQuiz,
} = require('../../../src/handlers/diversao/quiz.options');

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
  assert.equal(familiaPergunta({ p: 'Quem derrotou o Brasil na semifinal da Copa de 2014?', d: 'Futebol' }), 'selecao');
  assert.equal(familiaPergunta({ p: 'Quem derrotou a seleção brasileira na Copa de 2014?', d: 'Futebol' }), 'selecao');
  assert.equal(familiaPergunta({ p: 'Quem ganhou a Bola de Ouro em 2014?', d: 'Futebol' }), 'pessoa');
  assert.equal(familiaPergunta({ p: 'Em qual cidade foi disputada a final da Copa do Mundo de 2006?', d: 'Futebol' }), 'cidade');
  assert.equal(familiaPergunta({ p: 'Qual país sediou a Copa do Mundo masculina de 2022?', d: 'Futebol' }), 'pais');
  assert.equal(familiaPergunta({ p: 'Qual entidade organiza a Liga dos Campeões?', d: 'Futebol' }), 'organizacao');
  assert.equal(familiaPergunta({ p: 'Qual time italiano venceu a Champions League?', d: 'Futebol' }), 'equipe');
  assert.equal(familiaPergunta({ p: 'Qual é a capital do Canadá?', d: 'Geografia' }), 'cidade');
  assert.equal(familiaPergunta({ p: 'Qual é a derivada de tan(x)?', d: 'Cálculo' }), 'matematica');
});

test('perguntas numéricas recebem somente alternativas numéricas compatíveis, nunca nomes', () => {
  const pergunta = quiz.perguntasQuiz.find(item => item.p.includes('Quantas vezes Messi ganhou a Bola de Ouro'));
  assert.ok(pergunta);
  const bancoTema = quiz.perguntasQuiz.filter(item => item.d === pergunta.d);

  for (let rodada = 0; rodada < 100; rodada++) {
    const opcoes = gerarOpcoesQuiz(
      pergunta,
      bancoTema,
      quiz.BANCO_COMPLETO_QUIZ,
      alternativa => quiz.respostaCorresponde(alternativa, pergunta.r, pergunta.aliases || [])
    );
    assert.equal(opcoes.opcoes.length, 4);
    for (const opcao of opcoes.opcoes) {
      assert.equal(classificarFormatoResposta(opcao.texto), 'numero', pergunta.p + ' recebeu ' + opcao.texto);
    }
  }
});

test('perguntas sobre prêmios individuais recebem nomes de futebolistas, não respostas de outros temas', () => {
  const pergunta = {
    p: 'Quem ganhou a Bola de Ouro em 2014?',
    r: 'cristiano ronaldo',
    d: 'Futebol',
  };
  const bancoTema = quiz.perguntasQuiz.filter(item => item.d === 'Futebol');
  const opcoes = gerarOpcoesQuiz(
    pergunta,
    bancoTema,
    quiz.BANCO_COMPLETO_QUIZ,
    alternativa => quiz.respostaCorresponde(alternativa, pergunta.r, [])
  );
  const respostasDeJogadores = new Set(
    bancoTema
      .filter(item => familiaPergunta(item) === 'pessoa')
      .map(item => normalizar(String(item.r).split(/[\/|]/)[0]))
  );

  assert.equal(opcoes.opcoes.length, 4);
  for (const opcao of opcoes.opcoes) {
    assert.equal(classificarFormatoResposta(opcao.texto), 'texto');
    assert.ok(respostasDeJogadores.has(normalizar(opcao.texto)), 'opção estranha para Bola de Ouro: ' + opcao.texto);
  }
});

test('perguntas sobre adversários em copas recebem somente seleções, não sedes, países-sede ou estádios', () => {
  const pergunta = {
    p: 'Quem derrotou a seleção brasileira na Copa de 2014?',
    r: 'alemanha',
    d: 'Futebol',
  };
  const bancoTema = quiz.perguntasQuiz.filter(item => item.d === 'Futebol');
  const opcoes = gerarOpcoesQuiz(
    pergunta,
    bancoTema,
    quiz.BANCO_COMPLETO_QUIZ,
    alternativa => quiz.respostaCorresponde(alternativa, pergunta.r, [])
  );
  const respostasDeSelecoes = new Set(
    bancoTema
      .filter(item => familiaPergunta(item) === 'selecao')
      .map(item => normalizar(String(item.r).split(/[\/|]/)[0]))
  );

  assert.equal(opcoes.opcoes.length, 4);
  for (const opcao of opcoes.opcoes) {
    assert.ok(respostasDeSelecoes.has(normalizar(opcao.texto)), 'opção estranha para pergunta de seleção: ' + opcao.texto);
  }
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

  const letraD = {
    r: 'Alemanha',
    aliases: [],
    respostaCorreta: 'C',
    textoCorreto: 'Alemanha',
    opcoes: [
      { letra: 'A', texto: 'Brasil' },
      { letra: 'B', texto: 'Argentina' },
      { letra: 'C', texto: 'França' },
      { letra: 'D', texto: 'Alemanha' },
    ],
  };
  assert.equal(quiz.respostaQuizCorreta(letraD, 'D'), true);
  assert.equal(quiz.respostaQuizCorreta(letraD, 'D️⃣'), true);
  assert.equal(quiz.respostaQuizCorreta(letraD, '🇩'), true);
  assert.equal(quiz.respostaQuizCorreta(letraD, '🅳'), true);
  assert.equal(quiz.respostaQuizCorreta(letraD, '*D*'), true);
  assert.equal(quiz.respostaQuizCorreta(letraD, 'Opção D'), true);
  assert.equal(quiz.respostaQuizCorreta(letraD, 'Alternativa: D'), true);
  assert.equal(quiz.respostaQuizCorreta(letraD, 'C'), false);
});
