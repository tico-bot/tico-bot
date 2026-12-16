'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Usuario = require('../../../src/models/Usuario');
const LidMapping = require('../../../src/models/LidMapping');
const quiz = require('../../../src/handlers/diversao/quiz');
const {
  NIVEIS_DIFICULDADE_QUIZ,
  contarNiveisDificuldade,
  pontuarComplexidade,
  rotuloDificuldadeQuiz,
} = require('../../../src/handlers/diversao/quiz.difficulty');

const NIVEIS = Object.values(NIVEIS_DIFICULDADE_QUIZ);
const TEMAS_GERAIS = [
  'Futebol', 'História', 'Geografia', 'Ciência', 'Astronomia', 'Tecnologia',
  'Biologia', 'Química', 'Física', 'Matemática', 'Geometria', 'Cálculo',
  'Estatística', 'Basquete', 'Anime',
];

test('todos os bancos e subtemas oferecem perguntas fáceis, médias e difíceis', () => {
  const bancos = [
    ['quiz', quiz.perguntasQuiz],
    ['quiztiktok', quiz.perguntasQuizTikTok],
    ['quizmoda', quiz.perguntasQuizModa],
  ];

  for (const [nome, perguntas] of bancos) {
    assert.ok(perguntas.length > 0, nome + ' não pode estar vazio');
    for (const pergunta of perguntas) {
      assert.ok(NIVEIS.includes(pergunta.nivel), nome + ' tem pergunta sem nível: ' + pergunta.p);
    }

    const porTema = new Map();
    for (const pergunta of perguntas) {
      if (!porTema.has(pergunta.d)) porTema.set(pergunta.d, []);
      porTema.get(pergunta.d).push(pergunta);
    }

    for (const [tema, grupo] of porTema) {
      const contagem = contarNiveisDificuldade(grupo);
      for (const nivel of NIVEIS) {
        assert.ok(contagem[nivel] > 0, nome + '/' + tema + ' sem perguntas ' + nivel);
      }
    }
  }

  for (const tema of TEMAS_GERAIS) {
    assert.ok(quiz.perguntasQuiz.some(pergunta => pergunta.d === tema), 'tema ausente: ' + tema);
  }
});

test('perguntas de cálculo com derivadas são mais complexas que perguntas de regra básica', () => {
  const basica = { p: 'Quantos jogadores de cada equipe começam uma partida de futebol em campo?', r: '11', d: 'Futebol' };
  const avancada = { p: 'Qual é a derivada de tan(x), quando cos(x) é diferente de zero?', r: 'secante ao quadrado de x', d: 'Cálculo' };
  assert.ok(pontuarComplexidade(avancada) > pontuarComplexidade(basica));
});

test('a dificuldade é sorteada a cada rodada nos comandos gerais e temáticos', async t => {
  t.mock.method(LidMapping, 'findOne', () => ({ lean: async () => null }));
  t.mock.method(LidMapping, 'find', () => ({
    select() { return this; },
    lean: async () => [],
  }));
  t.mock.method(Usuario, 'findOne', () => ({ lean: async () => null }));
  t.mock.method(Usuario, 'updateOne', async () => ({ upsertedCount: 0 }));
  t.mock.method(Usuario, 'findOneAndUpdate', async () => ({
    quizDaily: { windowStartedAt: new Date(), count: 1 },
  }));

  const grupo = '120363000000000000@g.us';
  const jogador = '5511999999998@s.whatsapp.net';
  const mensagens = [];
  const sock = { sendMessage: async (_jid, payload) => mensagens.push(payload.text) };
  let sorteio = 0;
  t.mock.method(Math, 'random', () => sorteio);

  const casos = [
    { comando: '/quiz', sorteio: 0.05, nivel: 'facil', banco: quiz.perguntasQuiz },
    { comando: '/quizfut', sorteio: 0.40, nivel: 'medio', banco: quiz.perguntasQuiz.filter(q => q.d === 'Futebol') },
    { comando: '/quizmat', sorteio: 0.80, nivel: 'dificil', banco: quiz.perguntasQuiz.filter(q => ['Matemática', 'Geometria', 'Cálculo', 'Estatística'].includes(q.d)) },
    { comando: '/quizctec', sorteio: 0.10, nivel: 'facil', banco: quiz.perguntasQuiz.filter(q => ['Ciência', 'Astronomia', 'Tecnologia', 'Biologia', 'Química', 'Física'].includes(q.d)) },
    { comando: '/quiztiktok', sorteio: 0.50, nivel: 'medio', banco: quiz.perguntasQuizTikTok },
    { comando: '/quizmoda', sorteio: 0.90, nivel: 'dificil', banco: quiz.perguntasQuizModa },
  ];

  t.after(() => {
    const estado = quiz.quizState.get(jogador);
    if (estado?.timeout) clearTimeout(estado.timeout);
    quiz.quizState.delete(jogador);
  });

  for (const caso of casos) {
    sorteio = caso.sorteio;
    const msg = {
      key: { remoteJid: grupo, participant: jogador },
      message: { conversation: caso.comando },
    };
    await quiz.handleQuiz(sock, msg, grupo, 'Jogador', jogador, caso.comando);

    const estado = quiz.quizState.get(jogador);
    assert.ok(estado, caso.comando + ' deve iniciar um quiz');
    assert.equal(estado.nivel, caso.nivel, caso.comando + ' deve sortear o nível esperado');
    assert.ok(
      caso.banco.some(pergunta => pergunta.nivel === caso.nivel && pergunta.r === estado.r),
      caso.comando + ' misturou temas ou dificuldades'
    );
    assert.deepEqual(estado.opcoes.map(opcao => opcao.letra), ['A', 'B', 'C', 'D']);
    assert.equal(estado.opcoes.length, 4);
    assert.equal(
      estado.opcoes.find(opcao => opcao.letra === estado.respostaCorreta)?.texto,
      estado.textoCorreto
    );
    assert.match(mensagens.at(-1), /^┏━ 🧠 DESAFIO DO QUIZ ━┓/);
    assert.match(mensagens.at(-1), new RegExp('DIFICULDADE: ' + rotuloDificuldadeQuiz(caso.nivel)));
    assert.match(mensagens.at(-1), /A\)\*|A\)/);
    assert.match(mensagens.at(-1), /B\)\*|B\)/);
    assert.match(mensagens.at(-1), /C\)\*|C\)/);
    assert.match(mensagens.at(-1), /D\)\*|D\)/);
  }
});

test('o identificador de resposta aceita somente as alternativas A, B, C e D', () => {
  for (const letra of ['A', 'B', 'C', 'D', 'a', 'b', 'c', 'd']) {
    assert.equal(quiz.identificarOpcaoQuiz(letra), letra.toUpperCase());
  }
  assert.equal(quiz.identificarOpcaoQuiz('A)'), 'A');
  assert.equal(quiz.identificarOpcaoQuiz('opcao b'), 'B');
  assert.equal(quiz.identificarOpcaoQuiz('Opção D'), 'D');
  assert.equal(quiz.identificarOpcaoQuiz('Alternativa: D'), 'D');
  assert.equal(quiz.identificarOpcaoQuiz('D️⃣'), 'D');
  assert.equal(quiz.identificarOpcaoQuiz('🇩'), 'D');
  assert.equal(quiz.identificarOpcaoQuiz('🅳'), 'D');
  assert.equal(quiz.identificarOpcaoQuiz('*D*'), 'D');
  assert.equal(quiz.identificarOpcaoQuiz('E'), null);
  assert.equal(quiz.identificarOpcaoQuiz('Messi'), null);
});
