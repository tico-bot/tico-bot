'use strict';

const { perguntasQuiz, perguntasQuizTikTok, perguntasQuizModa, QUIZ_GOLD_REWARD } = require('./quiz');
const {
  formatarCartaoTicoOrnamentado,
  compactarCabecalhoCartaoTico,
} = require('../../utils/mensagens');

async function handleQuizHelp(sock, msg, jid, prefix = '/') {
  const P = typeof prefix === 'string' && prefix ? prefix : '/';
  const numero = new Intl.NumberFormat('pt-BR');
  const totalBancos = perguntasQuiz.length + perguntasQuizTikTok.length + perguntasQuizModa.length;
  const porTema = tema => perguntasQuiz.filter(q => q.d === tema).length;
  const filtrar = temas => perguntasQuiz.filter(q => temas.includes(q.d));
  const bancoMatematica = filtrar(['Matemática', 'Geometria', 'Cálculo', 'Estatística']);
  const bancoCiencias = filtrar(['Ciência', 'Astronomia', 'Tecnologia', 'Biologia', 'Química', 'Física']);

  const linhas = [
    '📚 BANCOS: ' + numero.format(totalBancos) + ' PERGUNTAS NO TOTAL',
    '  ▸ Quiz geral: ' + numero.format(perguntasQuiz.length) + ' perguntas',
    '',
    '🎚️ DIFICULDADE AUTOMÁTICA',
    '  ▸ O Tico sorteia Fácil, Médio ou Difícil a cada rodada.',
    '  ▸ A dificuldade não precisa ser escolhida pelo jogador.',
    '',
    '🎮 TEMAS E COMANDOS',
    '  ⚽ ' + P + 'quizfut / ' + P + 'quizfutebol — Futebol (' + porTema('Futebol') + ' perguntas)',
    '  📜 ' + P + 'quizhis — História (' + porTema('História') + ' perguntas)',
    '  🌍 ' + P + 'quizgeo — Geografia (' + porTema('Geografia') + ' perguntas)',
    '  🏀 ' + P + 'quizbsq — Basquete (' + porTema('Basquete') + ' perguntas)',
    '  🎌 ' + P + 'quizanime — Anime (' + porTema('Anime') + ' perguntas)',
    '  📱 ' + P + 'quiztiktok — trends, memes e casos de famosos (' + perguntasQuizTikTok.length + ' perguntas)',
    '  👗 ' + P + 'quizmoda — história, marcas, estilos e tecidos (' + perguntasQuizModa.length + ' perguntas)',
    '  🧮 ' + P + 'quizmat — Matemática, Geometria, Cálculo e Estatística (' +
      bancoMatematica.length + ' perguntas)',
    '     └ Matemática ' + porTema('Matemática') + ' · Geometria ' + porTema('Geometria') +
      ' · Cálculo ' + porTema('Cálculo') + ' · Estatística ' + porTema('Estatística'),
    '  🔬 ' + P + 'quizctec — Ciências e tecnologia (' +
      bancoCiencias.length + ' perguntas)',
    '     └ Ciência ' + porTema('Ciência') + ' · Astronomia ' + porTema('Astronomia') +
      ' · Tecnologia ' + porTema('Tecnologia'),
    '     └ Biologia ' + porTema('Biologia') + ' · Química ' + porTema('Química') +
      ' · Física ' + porTema('Física'),
    '  🎲 ' + P + 'quiz — sorteia uma pergunta de qualquer tema (' +
      numero.format(perguntasQuiz.length) + ' perguntas)',
    '  ℹ️ Reabra esta ajuda com ' + P + 'quizhelp.',
    '',
    '📖 COMO JOGAR',
    '  1. Envie o comando geral ou o tema desejado.',
    '  2. O Tico sorteia a dificuldade e apresenta quatro alternativas.',
    '  3. Responda com a letra *A, B, C ou D* em até 30 segundos.',
    '  4. Também é possível escrever a resposta por extenso.',
    '',
    '✅ RESPOSTAS FLEXÍVEIS',
    '  • Maiúsculas ou minúsculas não fazem diferença.',
    '  • Acentos, espaços duplicados e pontuação são normalizados.',
    '  • Nomes podem ser respondidos por uma parte válida.',
    '  • Pequenos erros de digitação são tolerados.',
    '  • Siglas e apelidos conhecidos também são aceitos quando cadastrados, como SP, RJ, EUA e CR7.',
    '',
    '🏆 PONTOS E RECOMPENSAS',
    '  • Cada acerto: +10 pontos e +' + numero.format(QUIZ_GOLD_REWARD) + ' Pratas.',
    '  • Três respostas certas no dia: +500 Pratas extras.',
    '  • Top 3 diário: primeiro grupo às 18h30; os demais recebem em intervalos de 40 minutos:',
    '    🥇 10.000 · 🥈 5.000 · 🥉 3.500 Pratas.',
    '  • Consulte sua pontuação com ' + P + 'pontos e o ranking com ' + P + 'rankjogos.',
    '',
    '⏱️ LIMITE DE PARTICIPAÇÃO',
    '  Cada jogador pode iniciar até 30 quizzes a cada 30 minutos.',
    '',
    '💡 Dica: responda com o nome, número, sigla ou abreviação que identifique corretamente a resposta.',
  ].join('\n');

  const texto = compactarCabecalhoCartaoTico(
    formatarCartaoTicoOrnamentado('🧠 AJUDA DO QUIZ', linhas)
  );
  await sock.sendMessage(jid, { text: texto }, { quoted: msg });
}

module.exports = { handleQuizHelp };
