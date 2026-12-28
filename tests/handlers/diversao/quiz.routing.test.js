'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const Usuario = require('../../../src/models/Usuario');
const LidMapping = require('../../../src/models/LidMapping');
const {
  handleQuiz,
  quizState,
  perguntasQuiz,
  perguntasQuizTikTok,
  perguntasQuizModa,
  resolverFiltroQuiz,
  resolverBancoQuiz,
  ehComandoQuiz,
  normalizarComandoQuiz,
  hasActiveQuizForMessage,
  hasInteractiveQuizToken,
  montarCorpoPerguntaInterativaQuiz,
} = require('../../../src/handlers/diversao/quiz');

function bancoDoComando(comando) {
  const especial = resolverBancoQuiz(comando);
  if (especial) return especial;
  const filtro = resolverFiltroQuiz(comando);
  return filtro ? perguntasQuiz.filter(filtro) : perguntasQuiz;
}

test('quiz ativo continua reconhecendo o participante quando o WhatsApp alterna PN e LID', () => {
  const pn = '5565993354137@s.whatsapp.net';
  const lid = '123456789012345@lid';
  const state = {
    r: 'Alemanha',
    aliases: [],
    respostaCorreta: 'D',
    textoCorreto: 'Alemanha',
    opcoes: [
      { letra: 'A', texto: 'Brasil' },
      { letra: 'B', texto: 'Argentina' },
      { letra: 'C', texto: 'França' },
      { letra: 'D', texto: 'Alemanha' },
    ],
    resolvedJid: pn,
    idGrupo: '120363000000000000@g.us',
    timeout: setTimeout(() => {}, 60_000),
  };
  quizState.set(pn, state);
  const msg = {
    key: {
      remoteJid: '120363000000000000@g.us',
      participant: lid,
      participantPn: pn,
    },
    message: { conversation: 'D' },
  };

  try {
    assert.equal(hasActiveQuizForMessage(msg, lid), true);
    assert.equal(hasActiveQuizForMessage({ ...msg, key: { ...msg.key, remoteJid: '120363000000000001@g.us' } }, lid), false);
  } finally {
    clearTimeout(state.timeout);
    quizState.delete(pn);
  }
});

test('token de pergunta interativa só é válido no grupo em que o quiz foi criado', () => {
  const token = 'abcdef0123456789';
  const grupo = '120363000000000099@g.us';
  const state = { interactiveToken: token, idGrupo: grupo };
  quizState.set('quiz-interactive-token-test', state);
  try {
    assert.equal(hasInteractiveQuizToken(token, grupo), true);
    assert.equal(hasInteractiveQuizToken(token, '120363000000000098@g.us'), false);
    assert.equal(hasInteractiveQuizToken('another-token', grupo), false);
  } finally {
    quizState.delete('quiz-interactive-token-test');
  }
});

test('todos os temas gerais possuem um banco não vazio ligado ao comando correcto', () => {
  const comandos = [
    ['quizfut', 'Futebol'],
    ['quizfutebol', 'Futebol'],
    ['quizhis', 'História'],
    ['quizgeo', 'Geografia'],
    ['quizbsq', 'Basquete'],
    ['quizanime', 'Anime'],
  ];

  for (const [comando, tema] of comandos) {
    const filtro = resolverFiltroQuiz(comando);
    assert.equal(typeof filtro, 'function', comando);
    const perguntas = perguntasQuiz.filter(filtro);
    assert.ok(perguntas.length > 0, comando + ' não pode ter banco vazio');
    assert.ok(perguntas.every(pergunta => pergunta.d === tema), comando + ' mistura temas');
  }

  assert.equal(perguntasQuiz.filter(resolverFiltroQuiz('quizctec')).length, 335);
  assert.equal(perguntasQuiz.filter(resolverFiltroQuiz('quizmat')).length, 227);
  assert.equal(ehComandoQuiz('quiz'), true);
  assert.equal(ehComandoQuiz('quiztiktok'), true);
  assert.equal(ehComandoQuiz('quizmoda'), true);
  assert.equal(normalizarComandoQuiz('#QUIZGEO'), 'quizgeo');
});

test('todos os temas iniciam uma pergunta e substituem correctamente um quiz pendente', async t => {
  const grupo = '120363000000000000@g.us';
  const jogador = '5511999999999@s.whatsapp.net';

  t.mock.method(LidMapping, 'findOne', () => ({
    lean: async () => null,
  }));
  t.mock.method(LidMapping, 'find', () => ({
    select() { return this; },
    lean: async () => [],
  }));
  t.mock.method(Usuario, 'findOne', () => ({
    lean: async () => null,
  }));
  t.mock.method(Usuario, 'updateOne', async () => ({ upsertedCount: 0 }));
  t.mock.method(Usuario, 'findOneAndUpdate', async () => ({
    quizDaily: { windowStartedAt: new Date(), count: 1 },
  }));

  const timeoutInicial = setTimeout(() => {}, 60_000);
  quizState.set(jogador, {
    r: 'resposta da pergunta anterior',
    aliases: [],
    resolvedJid: jogador,
    timeout: timeoutInicial,
  });

  t.after(() => {
    clearTimeout(timeoutInicial);
    const estado = quizState.get(jogador);
    if (estado?.timeout) clearTimeout(estado.timeout);
    quizState.delete(jogador);
  });

  const mensagens = [];
  const sock = {
    sendMessage: async (_jid, payload) => mensagens.push(payload.text),
  };
  const comandos = [
    'quizgeo',
    'quizfut',
    'quizfutebol',
    'quizhis',
    'quizbsq',
    'quizanime',
    'quizctec',
    'quizmat',
    'quiztiktok',
    'quizmoda',
    'quiz',
  ];
  const timeoutsCriados = [timeoutInicial];

  for (const comando of comandos) {
    const caption = '/' + comando;
    const msg = {
      key: { remoteJid: grupo, participant: jogador },
      message: { conversation: caption },
    };
    const mensagensAntes = mensagens.length;
    const timeoutAnterior = quizState.get(jogador)?.timeout;

    await handleQuiz(sock, msg, grupo, 'Jogador', jogador, caption);

    assert.equal(mensagens.length, mensagensAntes + 1, caption + ' deve enviar uma pergunta');
    assert.match(juntarContinuacoesVisuais(mensagens.at(-1)), /^┏━ 🧠 DESAFIO DO QUIZ ━┓/, caption + ' deve usar um cabeçalho compacto');
    assert.match(juntarContinuacoesVisuais(mensagens.at(-1)), /DESAFIO DO QUIZ/, caption + ' deve identificar o tema');
    assert.match(juntarContinuacoesVisuais(mensagens.at(-1)), /A\)\*.*B\)\*.*C\)\*.*D\)\*/s, caption + ' deve exibir as quatro alternativas');
    assert.ok(juntarContinuacoesVisuais(mensagens.at(-1)).includes('ou escreva o *texto da alternativa*'), caption + ' deve aceitar resposta pela letra ou pelo texto da alternativa');
    assert.match(juntarContinuacoesVisuais(mensagens.at(-1)), /30 segundos/, caption + ' deve mostrar o tempo de resposta');

    const estadoNovo = quizState.get(jogador);
    assert.ok(estadoNovo, caption + ' deve deixar uma pergunta activa');
    const banco = bancoDoComando(comando);
    assert.ok(
      banco.some(pergunta => pergunta.r === estadoNovo.r),
      caption + ' deve seleccionar a resposta do banco correcto'
    );

    if (timeoutAnterior) {
      assert.equal(timeoutAnterior._destroyed, true, caption + ' deve cancelar o temporizador anterior');
    }
    if (estadoNovo.timeout) timeoutsCriados.push(estadoNovo.timeout);
  }

  assert.equal(timeoutInicial._destroyed, true, 'o temporizador que existia antes dos comandos deve ser cancelado');
  assert.equal(mensagens.length, comandos.length, 'cada comando deve produzir exactamente uma pergunta');
});

test('cartão interactivo do Quiz apresenta os mesmos detalhes essenciais do modo tradicional', () => {
  const texto = montarCorpoPerguntaInterativaQuiz(
    {
      d: 'Geografia',
      nivel: 'medio',
      p: 'Qual é a capital da Etiópia?',
    },
    {
      opcoes: [
        { letra: 'A', texto: 'Nairóbi' },
        { letra: 'B', texto: 'Adis Abeba' },
        { letra: 'C', texto: 'Cartum' },
        { letra: 'D', texto: 'Asmara' },
      ],
    },
    { count: 4 },
    26
  );

  assert.match(juntarContinuacoesVisuais(texto), /TEMA:\* Geografia/);
  assert.match(juntarContinuacoesVisuais(texto), /DIFICULDADE:\* MÉDIO/);
  assert.match(juntarContinuacoesVisuais(texto), /Qual é a capital da Etiópia/);
  assert.match(juntarContinuacoesVisuais(texto), /A\)\* Nairóbi/);
  assert.match(juntarContinuacoesVisuais(texto), /B\)\* Adis Abeba/);
  assert.match(juntarContinuacoesVisuais(texto), /C\)\* Cartum/);
  assert.match(juntarContinuacoesVisuais(texto), /D\)\* Asmara/);
  assert.match(juntarContinuacoesVisuais(texto), /Seleccionar resposta/);
  assert.match(juntarContinuacoesVisuais(texto), /A, B, C ou D/);
  assert.match(juntarContinuacoesVisuais(texto), /texto da alternativa/);
  assert.match(juntarContinuacoesVisuais(texto), /30 segundos/);
  assert.match(juntarContinuacoesVisuais(texto), /4\/30/);
  assert.match(juntarContinuacoesVisuais(texto), /26 restante\(s\)/);
  assert.match(juntarContinuacoesVisuais(texto), /3 acertos/);
  assert.match(juntarContinuacoesVisuais(texto), /500 Pratas extras/);
});
