'use strict';
require('./helpers/group-moderation-store').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const router = require('./helpers/router-source');

test('quiz ativo intercepta texto livre e respostas Native Flow validadas, sem capturar outros comandos', () => {
  assert.ok(router.includes("const respostaQuizInterativa = /^\\/quizresposta [a-d] [a-f0-9]{16}$/i.test(interactivePlayCommand)"));
  assert.ok(router.includes("&& modoInterfaceAtual === 'interativo';"));
  assert.ok(router.includes("diversaoHandler.hasInteractiveQuizToken?.(interactivePlayCommand.split(/\\s+/)[2], jid);"));
  assert.match(
    router,
    /hasActiveQuizForMessage\?\.\(msg, senderJid\) && \(!isAnyCmd\(raw\) \|\| respostaQuizInterativa\)/
  );
  assert.match(router, /\|\| quizInterativoExiste\)/);
  assert.match(router, /matchCmd\(cmdWord, 'quizhelp'\)/);
  assert.match(router, /matchCmd\(cmdWord, 'quiztiktok'\)/);
  assert.match(router, /matchCmd\(cmdWord, 'quizmoda'\)/);
  assert.match(router, /matchCmd\(cmdWord, 'quizfutebol'\)/);
  assert.match(router, /matchCmd\(cmdWord, 'quizgeo'\)/);
  assert.match(router, /matchCmd\(cmdWord, 'quizmat'\)/);
  assert.match(router, /matchCmd\(cmdWord, 'quizctec'\)/);
  assert.match(router, /matchCmd\(cmdWord, 'quizhis'\)/);
  assert.match(router, /matchCmd\(cmdWord, 'quizbsq'\)/);
  assert.match(router, /matchCmd\(cmdWord, 'quizanime'\)/);
});

test('os comandos de quiz são reconhecidos por nome completo, sem capturar prefixos desconhecidos', () => {
  const ajuda = router.indexOf("matchCmd(cmdWord, 'quizhelp')");
  const quizGeral = router.indexOf("matchCmd(cmdWord, 'quiz')");
  assert.notEqual(ajuda, -1, 'a rota específica de ajuda precisa existir');
  assert.notEqual(quizGeral, -1, 'a rota exacta de /quiz precisa existir');
  assert.ok(ajuda < quizGeral, '/quizhelp deve ser verificado antes do /quiz');
  assert.doesNotMatch(router, /matchCmdStart\(cmd, 'quiz'\)/);
  assert.match(router, /identificarQuizDesconhecido\(cmdWord, VALID_PREFIXES\)/);
});

test('a condição do estado ativo preserva os comandos e encaminha respostas interativas autorizadas', () => {
  const inicio = router.indexOf('// ── Quiz ativo');
  const fim = router.indexOf('// ── Resposta pendente de !saquear', inicio);
  const trecho = router.slice(inicio, fim);
  assert.match(trecho, /hasActiveQuizForMessage\?\.\(msg, senderJid\) && \(!isAnyCmd\(raw\) \|\| respostaQuizInterativa\)/);
  assert.match(trecho, /quizInterativoExiste\) \{/);
  assert.match(trecho, /handleQuiz\(\s*sock, msg, jid, author, senderJid, caption,\s*\{ modoInterface: modoInterfaceAtual \}\s*\)/);
});

test('a rota chama o handler de ajuda antes dos comandos de quiz', () => {
  assert.match(
    router,
    /if \(matchCmd\(cmdWord, 'quizhelp'\)\) \{\s*await diversaoHandler\.handleQuizHelp\(sock, msg, jid, getPrefix\(jid\)\);\s*return true;\s*\}/
  );
  assert.ok(
    router.indexOf("matchCmd(cmdWord, 'quizhelp')") < router.indexOf("matchCmd(cmdWord, 'quiz')"),
    'a rota específica precisa vir antes da rota geral'
  );
});

test('comandos de Quiz desconhecidos recebem cartão com cabeçalho compacto', () => {
  assert.match(router, /compactarCabecalhoCartaoTico\(/);
  assert.match(router, /formatarCartaoTicoOrnamentado\('⚠️ COMANDO DE QUIZ NÃO ENCONTRADO'/);
});

test('o handler de /quizhelp é exportado para o roteador', () => {
  const diversaoIndex = fs.readFileSync(path.resolve(__dirname, '../src/handlers/diversao/index.js'), 'utf8');
  assert.ok(diversaoIndex.includes("const { handleQuizHelp } = require('./quizHelp')"));
  assert.ok(diversaoIndex.includes('handleQuizHelp,'));
});
