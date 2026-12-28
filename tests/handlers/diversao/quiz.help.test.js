'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const { handleQuizHelp } = require('../../../src/handlers/diversao/quizHelp');
const { perguntasQuiz, perguntasQuizTikTok, perguntasQuizModa, QUIZ_GOLD_REWARD } = require('../../../src/handlers/diversao/quiz');

test('/quizhelp explica os temas, os comandos e as regras', async () => {
  const sent = [];
  const sock = { sendMessage: async (_jid, payload, options) => sent.push({ payload, options }) };
  const msg = { key: { id: 'quizhelp-test' } };

  await handleQuizHelp(sock, msg, 'grupo@g.us', '/');

  assert.equal(sent.length, 1);
  const text = sent[0].payload.text;
  assert.match(juntarContinuacoesVisuais(text), /^┏━ 🧠 AJUDA DO QUIZ ━┓/);
  assert.match(juntarContinuacoesVisuais(text), /DIFICULDADE AUTOMÁTICA/);
  assert.match(juntarContinuacoesVisuais(text), /Tico sorteia Fácil, Médio ou Difícil a cada rodada/);
  assert.match(juntarContinuacoesVisuais(text), /A, B, C ou D/);
  assert.doesNotMatch(juntarContinuacoesVisuais(text), /quiz fácil|quizfut médio|quizmat difícil/);
  assert.ok(juntarContinuacoesVisuais(text).includes(perguntasQuiz.length.toLocaleString('pt-BR')));
  assert.ok(juntarContinuacoesVisuais(text).includes((perguntasQuiz.length + perguntasQuizTikTok.length + perguntasQuizModa.length).toLocaleString('pt-BR')));
  for (const command of ['/quiz', '/quizfut', '/quizfutebol', '/quizhis', '/quizgeo', '/quizmat', '/quizctec', '/quizbsq', '/quizanime', '/quiztiktok', '/quizmoda']) {
    assert.ok(juntarContinuacoesVisuais(text).includes(command), 'faltou ' + command);
  }
  for (const theme of ['Futebol', 'História', 'Geografia', 'Basquete', 'Anime', 'Astronomia', 'Biologia', 'Química', 'Física', 'Geometria', 'Cálculo', 'Estatística']) {
    assert.ok(juntarContinuacoesVisuais(text).includes(theme), 'faltou o tema ' + theme);
  }
  assert.match(juntarContinuacoesVisuais(text), /30 segundos/);
  assert.match(juntarContinuacoesVisuais(text), /30 quizzes a cada 30 minutos/);
  assert.match(juntarContinuacoesVisuais(text), /10 pontos/);
  assert.equal(QUIZ_GOLD_REWARD, 450);
  assert.match(juntarContinuacoesVisuais(text), /450 Pratas/);
  assert.match(juntarContinuacoesVisuais(text), new RegExp(perguntasQuizTikTok.length + ' perguntas'));
  assert.match(juntarContinuacoesVisuais(text), new RegExp(perguntasQuizModa.length + ' perguntas'));
  assert.match(juntarContinuacoesVisuais(text), /500 Pratas extras/);
  assert.match(juntarContinuacoesVisuais(text), /horário próprio de premiação entre 13h e 23h/);
  assert.doesNotMatch(juntarContinuacoesVisuais(text), /18h30|intervalos de 40 minutos/);
  assert.equal(sent[0].options.quoted, msg);
});

test('/quizhelp respeita o prefixo configurado no grupo', async () => {
  let output = '';
  const sock = { sendMessage: async (_jid, payload) => { output = payload.text; } };
  await handleQuizHelp(sock, {}, 'grupo@g.us', '#');
  assert.match(juntarContinuacoesVisuais(output), /#quizfut/);
  assert.match(juntarContinuacoesVisuais(output), /#quizfutebol/);
  assert.match(juntarContinuacoesVisuais(output), /#quiztiktok/);
  assert.match(juntarContinuacoesVisuais(output), /#quizmoda/);
  assert.match(juntarContinuacoesVisuais(output), /#quizhelp/);
  assert.doesNotMatch(juntarContinuacoesVisuais(output), /\/quizfut/);
});
