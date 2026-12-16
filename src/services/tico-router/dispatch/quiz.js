'use strict';

function createQuizCommandDispatcher({
  matchCmd,
  identificarQuizDesconhecido,
  formatarCartaoTicoOrnamentado,
  compactarCabecalhoCartaoTico,
  diversaoHandler,
} = {}) {
  if (typeof matchCmd !== 'function' || typeof identificarQuizDesconhecido !== 'function') {
    throw new TypeError('O dispatcher de Quiz precisa das funções de matching e identificação.');
  }
  if (typeof formatarCartaoTicoOrnamentado !== 'function' ||
      typeof compactarCabecalhoCartaoTico !== 'function' ||
      !diversaoHandler) {
    throw new TypeError('A formatação do cartão e o handler de diversão são obrigatórios.');
  }

  return async function dispatchQuizCommand(context) {
    const {
      sock,
      msg,
      jid,
      cmdWord,
      VALID_PREFIXES,
      author,
      senderJid,
      caption,
      modoInterfaceAtual,
      contactNames,
      getPrefix,
    } = context;

    if (matchCmd(cmdWord, 'quizhelp')) {
      await diversaoHandler.handleQuizHelp(sock, msg, jid, getPrefix(jid));
      return true;
    }

    if (
      matchCmd(cmdWord, 'quiz') ||
      matchCmd(cmdWord, 'quizfut') || matchCmd(cmdWord, 'quizfutebol') ||
      matchCmd(cmdWord, 'quizctec') ||
      matchCmd(cmdWord, 'quizgeo') || matchCmd(cmdWord, 'quizmat') ||
      matchCmd(cmdWord, 'quizhis') || matchCmd(cmdWord, 'quizbsq') ||
      matchCmd(cmdWord, 'quizanime') || matchCmd(cmdWord, 'quiztiktok') ||
      matchCmd(cmdWord, 'quizmoda')
    ) {
      await diversaoHandler.handleQuiz(sock, msg, jid, author, senderJid, caption, {
        modoInterface: modoInterfaceAtual,
      });
      return true;
    }

    const unknownQuiz = identificarQuizDesconhecido(cmdWord, VALID_PREFIXES);
    if (unknownQuiz) {
      await sock.sendMessage(jid, {
        text: compactarCabecalhoCartaoTico(
          formatarCartaoTicoOrnamentado('⚠️ COMANDO DE QUIZ NÃO ENCONTRADO', [
            'O comando *' + unknownQuiz.prefix + unknownQuiz.comando + '* não existe.',
            '',
            'Consulte *' + unknownQuiz.prefix + 'quizhelp* para ver os quizzes disponíveis.',
          ])
        ),
      }, { quoted: msg });
      return true;
    }

    if (matchCmd(cmdWord, 'pontos')) {
      await diversaoHandler.handlePontos(sock, msg, jid, author, senderJid);
      return true;
    }
    if (matchCmd(cmdWord, 'rankjogos')) {
      await diversaoHandler.handleRankJogos(sock, msg, jid, contactNames);
      return true;
    }

    return false;
  };
}

module.exports = {
  createQuizCommandDispatcher,
};
