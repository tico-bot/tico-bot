'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleQuizHelp } = require('../../../src/handlers/diversao/quizHelp');
const { perguntasQuiz, perguntasQuizTikTok, perguntasQuizModa, QUIZ_GOLD_REWARD } = require('../../../src/handlers/diversao/quiz');

test('/quizhelp explica os temas, os comandos e as regras', async () => {
  const sent = [];
  const sock = { sendMessage: async (_jid, payload, options) => sent.push({ payload, options }) };
  const msg = { key: { id: 'quizhelp-test' } };

  await handleQuizHelp(sock, msg, 'grupo@g.us', '/');

  assert.equal(sent.length, 1);
  const text = sent[0].payload.text;
  assert.match(text, /^┏━ 🧠 AJUDA DO QUIZ ━┓/);
  assert.match(text, /DIFICULDADE AUTOMÁTICA/);
  assert.match(text, /Tico sorteia Fácil, Médio ou Difícil a cada rodada/);
  assert.match(text, /A, B, C ou D/);
  assert.doesNotMatch(text, /quiz fácil|quizfut médio|quizmat difícil/);
  assert.ok(text.includes(perguntasQuiz.length.toLocaleString('pt-BR')));
  assert.ok(text.includes((perguntasQuiz.length + perguntasQuizTikTok.length + perguntasQuizModa.length).toLocaleString('pt-BR')));
  for (const command of ['/quiz', '/quizfut', '/quizfutebol', '/quizhis', '/quizgeo', '/quizmat', '/quizctec', '/quizbsq', '/quizanime', '/quiztiktok', '/quizmoda']) {
    assert.ok(text.includes(command), 'faltou ' + command);
  }
  for (const theme of ['Futebol', 'História', 'Geografia', 'Basquete', 'Anime', 'Astronomia', 'Biologia', 'Química', 'Física', 'Geometria', 'Cálculo', 'Estatística']) {
    assert.ok(text.includes(theme), 'faltou o tema ' + theme);
  }
  assert.match(text, /30 segundos/);
  assert.match(text, /30 quizzes a cada 30 minutos/);
  assert.match(text, /10 pontos/);
  assert.equal(QUIZ_GOLD_REWARD, 450);
  assert.match(text, /450 Pratas/);
  assert.match(text, new RegExp(perguntasQuizTikTok.length + ' perguntas'));
  assert.match(text, new RegExp(perguntasQuizModa.length + ' perguntas'));
  assert.match(text, /500 Pratas extras/);
  assert.match(text, /horário próprio de premiação entre 13h e 23h/);
  assert.doesNotMatch(text, /18h30|intervalos de 40 minutos/);
  assert.equal(sent[0].options.quoted, msg);
});

test('/quizhelp respeita o prefixo configurado no grupo', async () => {
  let output = '';
  const sock = { sendMessage: async (_jid, payload) => { output = payload.text; } };
  await handleQuizHelp(sock, {}, 'grupo@g.us', '#');
  assert.match(output, /#quizfut/);
  assert.match(output, /#quizfutebol/);
  assert.match(output, /#quiztiktok/);
  assert.match(output, /#quizmoda/);
  assert.match(output, /#quizhelp/);
  assert.doesNotMatch(output, /\/quizfut/);
});
