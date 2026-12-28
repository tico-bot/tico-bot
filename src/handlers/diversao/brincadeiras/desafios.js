'use strict';

const { EU_NUNCA } = require('../brincadeiras-eununca');
const { VERDADES } = require('../brincadeiras-verdades');
const { DESAFIOS } = require('../brincadeiras-desafios');
const { PODRE_EXTRA } = require('../brincadeiras-extra');
const { montarCartaoJogo } = require('../cartao-jogo');
const { PPT_EXTRA } = require('../brincadeiras-futebol-extra');

const { getAlvo, isGroupChat } = require('./comum');

// ─── !eununca
async function handleEuNunca(sock, msg, content, jid) {
  const frase = EU_NUNCA[Math.floor(Math.random() * EU_NUNCA.length)];
  const reacoesGrupo = [
    '👆 Quem já fez, levanta a mão!',
    '😂 Quem se identificou pode contar a história, se quiser.',
    '🫣 Olhem uns para os outros: alguém vai admitir?',
    '😈 Quem nunca fez ganha esta rodada!',
    '👀 O grupo inteiro está tentando descobrir quem já fez.',
  ];
  const reacoesPrivado = [
    '📝 Pense se você já fez isso e marque um ponto para si.',
    '🤔 Responda com sinceridade: já fez ou nunca fez?',
    '🙈 Pode admitir para si mesmo; esta rodada é individual.',
    '🎯 Se já aconteceu, conte a história aqui na conversa, se sentir vontade.',
  ];
  const reacoes = isGroupChat(jid) ? reacoesGrupo : reacoesPrivado;
  const reacao = reacoes[Math.floor(Math.random() * reacoes.length)];

  await sock.sendMessage(jid, {
    text: `🙈 *EU NUNCA...* 🙈\n\n_"${frase}"_\n\n${reacao}`,
  }, { quoted: msg });
}

// ─── !anagrama
async function handleAnagrama(sock, msg, jid, caption) {
  if (!caption?.trim()) {
    await sock.sendMessage(jid, {
      text: '⚠️ Manda uma palavra!\nExemplo: *!anagrama banana*',
    }, { quoted: msg });
    return;
  }

  const palavra = caption.trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (palavra.length < 2 || palavra.length > 30) {
    await sock.sendMessage(jid, {
      text: '⚠️ Use uma palavra com 2 a 30 caracteres, sem espaços ou símbolos.',
    }, { quoted: msg });
    return;
  }

  const letras = Array.from(palavra);
  for (let i = letras.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [letras[i], letras[j]] = [letras[j], letras[i]];
  }
  if (letras.join('') === palavra && letras.length > 1) {
    [letras[0], letras[1]] = [letras[1], letras[0]];
  }
  const embaralhada = letras.join(' ').toUpperCase();

  await sock.sendMessage(jid, {
    text: `🔤 *ANAGRAMA*\n\n🔀 *${embaralhada}*\n\n_Qual é a palavra original?_\n\n🔒 *Gabarito:* ||${palavra.toUpperCase()}||`,
  }, { quoted: msg });
}

// ─── !ppt (pedra, papel, tesoura)
async function handlePpt(sock, msg, jid, caption) {
  const opcoes = ['pedra', 'papel', 'tesoura'];
  const bot = opcoes[Math.floor(Math.random() * 3)];
  const jogador = caption?.trim().toLowerCase();

  if (!opcoes.includes(jogador)) {
    await sock.sendMessage(jid, {
      text: '⚠️ Escolha uma opção válida!\nExemplo: *!ppt pedra* | *!ppt papel* | *!ppt tesoura*',
    }, { quoted: msg });
    return;
  }

  const emojis = { pedra: '🪨', papel: '📄', tesoura: '✂️' };

  const resultados = {
    empate: [
      '🤝 *EMPATE!* Pensamos igual! Somos a mesma pessoa?',
      '🤝 *EMPATE!* Sincronizados demais. Assustador.',
      '🤝 *EMPATE!* Nenhum de nós dois tem criatividade hoje.',
      '🤝 *EMPATE!* O universo não quis decidir agora.',
      ...PPT_EXTRA.empate,
    ],
    vitoria: [
      '🏆 *VOCÊ GANHOU!* Tá me humilhando? Parabéns. 😤',
      '🏆 *VOCÊ GANHOU!* Sorte de iniciante. Tô de olho em você. 👀',
      '🏆 *VOCÊ GANHOU!* Dessa vez foi. Da próxima não escapa. 😤',
      '🏆 *VOCÊ GANHOU!* Aceito a derrota com desonra total. 💀',
      ...PPT_EXTRA.vitoria,
    ],
    derrota: [
      '💀 *VOCÊ PERDEU!* Isso foi constrangedor. Tenta de novo! 😂',
      '💀 *VOCÊ PERDEU!* Previsível demais! Li sua mente. 🧠',
      '💀 *VOCÊ PERDEU!* Até eu fiquei com dó. Vai de novo! 😬',
      '💀 *VOCÊ PERDEU!* Não era difícil... mas conseguiu errar. 😂',
      ...PPT_EXTRA.derrota,
    ],
  };

  let tipo;
  if (jogador === bot) {
    tipo = 'empate';
  } else if (
    (jogador === 'pedra'   && bot === 'tesoura') ||
    (jogador === 'papel'   && bot === 'pedra')   ||
    (jogador === 'tesoura' && bot === 'papel')
  ) {
    tipo = 'vitoria';
  } else {
    tipo = 'derrota';
  }

  const resultado = resultados[tipo][Math.floor(Math.random() * resultados[tipo].length)];

  await sock.sendMessage(jid, {
    text: montarCartaoJogo('✂️ *PEDRA, PAPEL E TESOURA*', [
      `👤 *Sua escolha:* ${emojis[jogador]} ${jogador.toUpperCase()}`,
      `🤖 *Escolha do Tico:* ${emojis[bot]} ${bot.toUpperCase()}`,
      '',
      resultado,
    ]),
  }, { quoted: msg });
}

// ─── !verdadeoudesafio
async function handleVerdadeOuDesafio(sock, msg, jid) {
  const tipo = Math.random() > 0.5 ? 'VERDADE' : 'DESAFIO';

  const verdades = VERDADES;

  const desafios = DESAFIOS;

  const lista = tipo === 'VERDADE' ? verdades : desafios;
  const pergunta = lista[Math.floor(Math.random() * lista.length)];
  const icone = tipo === 'VERDADE' ? '🤭' : '😈';

  await sock.sendMessage(jid, {
    text:
      '🎮 *VERDADE OU DESAFIO* 🎮\n\n' +
      icone + ' *' + tipo + '*\n\n' +
      '❓ ' + pergunta + '\n\n' +
      '_Pode passar se não quiser responder ou cumprir. Não vale expor prints, senhas, dados pessoais ou segredos de terceiros._\n\n' +
      '_Qual é sua resposta?_',
  }, { quoted: msg });
}

// ─── !confissao
async function handleConfissao(sock, msg, jid) {
  const confissoes = [
    'Confesse algo ruim que você fez recentemente e não contou pra ninguém.',
    'Qual é sua confissão mais vergonhosa? Chegou a hora.',
    'Diga algo que ninguém aqui sabe sobre você. Pode ser qualquer coisa.',
    'Qual foi sua maior gafe? Conta com detalhes.',
    'Confesse algo que você nunca teve coragem de falar em voz alta.',
    'Qual foi a mentira mais absurda que você já contou e quase funcionou?',
    'Confesse algo que você faz escondido e teria vergonha de admitir publicamente.',
    'O que você fez de errado e nunca pediu desculpas? Chegou a hora.',
    'Qual foi a última vez que você fez algo e torceu pra ninguém descobrir?',
    'Confesse: você já julgou alguém injustamente? O que pensou?',
    'Qual é o hábito mais vergonhoso que você tem e não consegue largar?',
    'Confesse algo que você faz em casa que jamais faria na frente de outras pessoas.',
    'Qual foi a situação mais constrangedora da sua vida? Detalhes.',
    'Você já roubou algo? Não precisa ser grande coisa. Pode ser uma caneta. Confessa.',
    'Qual é o pensamento mais estranho que você já teve no meio da madrugada?',
  ];

  const confissao = confissoes[Math.floor(Math.random() * confissoes.length)];

  const encerramentos = isGroupChat(jid) ? [
    '💬 Responda aqui, sem julgamentos!',
    '👀 O grupo inteiro está esperando...',
    '🫣 Pode falar. Respeitem a privacidade de quem participar.',
    '😈 Coragem. É agora ou nunca.',
    '🤐 Solte essa verdade, se se sentir à vontade.',
  ] : [
    '💬 Responda aqui, sem julgamentos!',
    '🫣 Esta rodada é individual: responda apenas o que quiser.',
    '😈 Coragem. É agora ou nunca — mas você pode passar.',
    '🤐 Pode contar aqui, se se sentir à vontade.',
  ];

  const encerramento = encerramentos[Math.floor(Math.random() * encerramentos.length)];

  await sock.sendMessage(jid, {
    text: `🤐 *CONFISSÃO* 🤐\n\n_${confissao}_\n\n${encerramento}`,
  }, { quoted: msg });
}

// ─── !julgamento
async function handleJulgamento(sock, msg, jid, author, content, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = mentionedJid ? nome : author;

  const julgamentos = [
    { emoji: '😇', texto: `*${display}* é uma pessoa incrível que todo mundo deveria conhecer. Suspeito, mas ok.` },
    { emoji: '🧐', texto: `*${display}* guarda segredos pesados. Aquele olhar diz muito. Demais, inclusive.` },
    { emoji: '🤡', texto: `*${display}* é o(a) mais engraçado(a) do grupo, mesmo sem querer. Especialmente sem querer.` },
    { emoji: '👑', texto: `*${display}* nasceu pra ser famoso(a). O mundo ainda não descobriu, mas tá chegando lá.` },
    { emoji: '🔥', texto: `*${display}* é atraente e sabe muito bem disso. Perigoso(a) demais pra esse grupo.` },
    { emoji: '🦥', texto: `*${display}* é preguiçoso(a) no limite, mas com um charme inexplicável que salva tudo.` },
    { emoji: '🐉', texto: `*${display}* tem energia de chefe final de videogame. Ninguém derrota fácil.` },
    { emoji: '🎭', texto: `*${display}* é ator/atriz nato(a). Ninguém do grupo sabe quando é real ou performance.` },
    { emoji: '🧠', texto: `*${display}* sabe de tudo e usa isso pra bem ou pra mal, dependendo do humor do dia.` },
    { emoji: '🌪️', texto: `*${display}* é um caos ambulante, mas de um jeito que o grupo não consegue viver sem.` },
    { emoji: '🐺', texto: `*${display}* parece quieto(a), mas tá sempre observando tudo. Cuidado.` },
    { emoji: '🎯', texto: `*${display}* fala pouco, mas quando fala acerta em cheio. Cruel e eficiente.` },
    { emoji: '🧲', texto: `*${display}* atrai confusão sem perceber. Os problemas chegam sozinhos.` },
    { emoji: '🫠', texto: `*${display}* parece que tá bem, mas por dentro é uma novela das nove completa.` },
    { emoji: '🦊', texto: `*${display}* é mais esperto(a) do que aparenta. Muito mais. Cuidado com esse(a).` },
  ];

  const { emoji, texto } = julgamentos[Math.floor(Math.random() * julgamentos.length)];

  const veredictos = [
    '_Julgamento arbitrário e definitivo. Sem recurso! 😂_',
    '_O tribunal decidiu. Não cabe apelação. 🔨_',
    '_Isso é a verdade e ponto final. 💀_',
    '_Assine embaixo. É isso mesmo. 📋_',
  ];

  const veredicto = veredictos[Math.floor(Math.random() * veredictos.length)];

  await sock.sendMessage(jid, {
    text: `⚖️ *JULGAMENTO DE ${display.toUpperCase()}* ⚖️\n\n${emoji} ${texto}\n\n${veredicto}`,
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !podre
async function handlePodre(sock, msg, jid, author, content, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = mentionedJid ? nome : author;

  const insultos = [
    `Podre demais! Até o lixo revirou o nariz pra *${display}*! 🗑️`,
    `*${display}* tão podre que o esgoto entrou em greve. 🚽`,
    `Que nível de podridão, *${display}*! Isso é quase uma conquista! 🤢`,
    `*${display}* podre com orgulho! Uma lenda da podridão que o grupo vai lembrar por anos! 💀`,
    `Completamente podre! *${display}* entrou pro hall da fama da imundície! 😒`,
    `Podridão no nível máximo! *${display}* superou todas as expectativas! 🏆`,
    `*${display}* tão podre que até o detergente desistiu. 🧴`,
    `A podridão de *${display}* foi catalogada pela ciência. Material raro. 🔬`,
    `*${display}* podre desde sempre, mas hoje bateu recorde pessoal. Parabéns. 🎊`,
    `Nem a maldição consegue chegar perto de *${display}*. Muito podre. 😈`,
    ...PODRE_EXTRA.map(frase => frase.replaceAll('{nome}', display)),
  ];

  const insulto = insultos[Math.floor(Math.random() * insultos.length)];

  await sock.sendMessage(jid, {
    text: montarCartaoJogo('🤢 *TESTE DE PODRIDÃO*', [
      `👤 *Alvo:* ${display}`,
      '',
      insulto,
      '',
      '_Resultado aleatório, criado apenas para a brincadeira._',
    ]),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

module.exports = {
  handleEuNunca,
  handleAnagrama,
  handlePpt,
  handleVerdadeOuDesafio,
  handleConfissao,
  handleJulgamento,
  handlePodre,
};
