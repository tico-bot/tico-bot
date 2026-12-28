'use strict';

const catalogo = require('./faixas');

const fs   = require('fs');
const path = require('path');
const { logError } = require('../../../utils/logging');
const { FRANGO_EXTRA } = require('../brincadeiras-extra');
const { montarCartaoJogo } = require('../cartao-jogo');

const { getAlvo, buildBar, montarCartaoMedidorBrincadeira } = require('./comum');

// Catálogo compartilhado. Só a frase sorteada recebe o nome do participante.
function criarMedidor({ emoji, titulo, cor, faixas }) {
  return async function medir(sock, msg, content, jid, author, contactNames) {
    const contextInfo = content?.extendedTextMessage?.contextInfo;
    const sender = msg.key.participant || msg.key.remoteJid;
    const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, sender, contactNames, sock);
    const pct = Math.floor(Math.random() * 101);
    const display = mentionedJid ? nome : author;
    const faixa = faixas.find(item => pct < item.max);
    const modelo = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
    const frase = modelo.replaceAll('{nome}', () => display);
    const indicador = buildBar(pct, cor) + ' *' + pct + '%*';
    const text = montarCartaoMedidorBrincadeira({ emoji: emoji || faixa.emoji, titulo, display, indicador, frase });
    await sock.sendMessage(jid, { text, mentions: mentionedJid ? [alvoJid] : [] }, { quoted: msg });
  };
}

async function handleGay(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct = Math.floor(Math.random() * 101);

  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 11,
      emoji: '🧢',
      frases: [
        `Praticamente hétero, mas aquele olhar pro amigo foi longo demais, *${display}*. 👀`,
        `*${display}* jura que é 100% hétero... mas salvou umas fotos "por acidente". 🧢`,
        `Quase zero, *${display}*. Quase. Aquele crush no colega de sala não conta, né? 😏`,
        `*${display}* disse "não sou gay de jeito nenhum" e ajustou o cabelo no espelho por 10 minutos. 💅`,
      ],
    },
    {
      max: 31,
      emoji: '🌈',
      frases: [
        `*${display}* é curioso(a), né? Não precisa esconder, aqui é um lugar seguro. 😏`,
        `Um pouco curioso(a)... *${display}* pesquisou umas coisas no modo anônimo semana passada. 🌈`,
        `*${display}* disse "eu só estava testando" mas ninguém acreditou. 😂`,
        `Baixo, mas não zero. *${display}* sabe muito bem do que estamos falando. 👀`,
      ],
    },
    {
      max: 51,
      emoji: '🏳️‍🌈',
      frases: [
        `Na metade! *${display}* tá em cima do muro e o muro tá adorando. 😂`,
        `*${display}* é 50/50. Um dia hétero, outro dia "depende da vibe". 🏳️‍🌈`,
        `Meio a meio! *${display}* não escolhe time, joga pelos dois lados. ⚽`,
        `*${display}* na exata metade. Admite logo, porra, o grupo já sabe. 😅`,
      ],
    },
    {
      max: 71,
      emoji: '💅',
      frases: [
        `*${display}* tá saindo do armário aos poucos. A porta tá aberta, vai lá! 🚪`,
        `Acima da média! *${display}* ainda finge, mas cada vez menos. 💅`,
        `*${display}* chegou na festa e foi direto pra fila errada. Sem reclamar. 🎉`,
        `O armário de *${display}* tá com a dobradiça solta faz tempo. Empurra mais um pouco. 😂`,
      ],
    },
    {
      max: 90,
      emoji: '👨‍❤️‍👨',
      frases: [
        `Quase assumido(a)! *${display}* falta pouco, caralho! 🏳️‍🌈`,
        `*${display}* já tem a bandeirinha escondida na gaveta. É só uma questão de tempo. 🌈`,
        `Alto demais pra fingir, *${display}*. O grupo inteiro já sabe, menos você. 😏`,
        `*${display}* gritou "EU NÃO SOU GAY" e o autocorreto mudou pra "SOU GAY". 📱💀`,
      ],
    },
    {
      max: 100,
      emoji: '🌈✨',
      frases: [
        `Praticamente confirmado(a)! *${display}*, larga essa farsa! 🎉`,
        `*${display}* tá com 99% e ainda vai dizer "é fase". Vai, né. 😂`,
        `Quase 100%! *${display}* só não assumiu porque o Wi-Fi caiu na hora. 🏳️‍🌈✨`,
        `*${display}* comprou ingresso pra Parada do Orgulho "só pra ver como é". Com fantasia. 💅🎊`,
      ],
    },
    {
      max: 101,
      emoji: '🏆🌈',
      frases: [
        `100% GAY! Parabéns *${display}*, campeão(ã) absoluto(a)! Orgulhe-se! 🎊`,
        `MÁXIMO HISTÓRICO! *${display}* zerou o hetero e não olhou pra trás! 🏆🌈`,
        `*${display}* chegou nos 100% e o grupo inteiro aplaudiu de pé. 👏🌈`,
        `100%! *${display}* não é do armário, é da vitrine iluminada com confete! 🎉🏆`,
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct);

  await sock.sendMessage(jid, {
    text: [
      '?????????????????????????',
      `? ${faixa.emoji} GAYÔMETRO DE ${display}`,
      '?????????????????????????',
      `?? ${barra} *${pct}%*`,
      '?',
      `?? _${frase}_`,
      '?????????????????????????',
    ].join('\n'),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// /hetero e /hétero: brincadeira no mesmo formato do /gay.
async function handleHetero(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct = Math.floor(Math.random() * 101);
  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 11,
      emoji: '\u{1F9CA}',
      frases: [
        '*' + display + '* est\u00e1 praticamente zerado no heter\u00f4metro. O radar nem ligou.',
        'O Cupido procurou um sinal h\u00e9tero em *' + display + '* e voltou de m\u00e3os vazias.',
      ],
    },
    {
      max: 31,
      emoji: '\u{1F9ED}',
      frases: [
        '*' + display + '* tem uma fa\u00edsca h\u00e9tero. Pequena, mas o sensor detectou.',
        'Algum interesse apareceu, mas o heter\u00f4metro de *' + display + '* ainda est\u00e1 t\u00edmido.',
      ],
    },
    {
      max: 51,
      emoji: '\u{1F495}',
      frases: [
        '*' + display + '* est\u00e1 no meio-termo: 50/50 e o Cupido pediu uma reuni\u00e3o.',
        'O heter\u00f4metro de *' + display + '* ficou em cima do muro.',
      ],
    },
    {
      max: 71,
      emoji: '\u{1F498}',
      frases: [
        'Mais da metade! O radar h\u00e9tero de *' + display + '* j\u00e1 est\u00e1 funcionando.',
        '*' + display + '* est\u00e1 demonstrando uma tend\u00eancia h\u00e9tero bem consistente.',
      ],
    },
    {
      max: 91,
      emoji: '\u{1F49E}',
      frases: [
        'Quase no topo! O Cupido j\u00e1 est\u00e1 a fazer hora extra por causa de *' + display + '*.',
        'O heter\u00f4metro de *' + display + '* est\u00e1 quase a pedir certificado.',
      ],
    },
    {
      max: 101,
      emoji: '\u{1F451}',
      frases: [
        '100% H\u00c9TERO! *' + display + '* zerou o heter\u00f4metro e o Cupido pode encerrar o expediente.',
        'Pontua\u00e7\u00e3o m\u00e1xima! *' + display + '* est\u00e1 oficialmente no topo do heter\u00f4metro.',
      ],
    },
  ];

  const faixa = faixas.find(item => pct < item.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct);

  await sock.sendMessage(jid, {
    text: faixa.emoji + ' *HETER\u00d4METRO DE ' + display.toUpperCase() + '*\n\n' + barra + ' *' + pct + '%*\n\n_' + frase + '_',
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// /lesbica
async function handleLesbica(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct     = Math.floor(Math.random() * 101);
  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 10, emoji: '👩',
      frases: [
        'Hétero assumida! Nem cogita! 💁‍♀️',
        'Straight raiz! Nem em sonho! 😂',
        'Mais hétero impossível. Tá tudo bem. 🙂',
        'Zero por cento. Completamente no time oposto. 🚫',
      ],
    },
    {
      max: 30, emoji: '🌸',
      frases: [
        'Um olhar aqui, outro ali... curiosidade né? 👀',
        'Acha algumas mulheres "bonitas demais"... só isso, né? 😏',
        'Ainda tá na fase de "admiro muito ela". Claro. 🌸',
        'Segue muita conta feminina no Insta "por estética". Tá bom. 📱',
      ],
    },
    {
      max: 50, emoji: '🌈',
      frases: [
        'Na metade do caminho! Admite logo! 😏',
        'Fifty-fifty! O armário tá entreaberto! 🚪',
        'Nem hétero nem assumida. Vibes no meio do caminho! 🤔',
        'Tá na dúvida existencial. O coração sabe a resposta. 💭',
      ],
    },
    {
      max: 70, emoji: '💅',
      frases: [
        'Bastante assumida! A vibe não mente! 💋',
        'O jeito que olha pra algumas mulheres já entregou tudo. 👀',
        'O grupo já sabe. Só falta você admitir. 😂',
        'A playlist do Spotify já denunciou faz tempo. 🎵',
      ],
    },
    {
      max: 89, emoji: '👭',
      frases: [
        'Quase 100%! Falta só confirmar oficialmente! 🏳️‍🌈',
        'Praticamente saindo do armário ao vivo! A porta tá aberta! 🚪✨',
        'O grupo todo já sabe. É só uma questão de tempo. ⏳',
        'Ninguém acredita mais que é "só amizade". 😂',
      ],
    },
    {
      max: 99, emoji: '🌈✨',
      frases: [
        'Praticamente confirmada! Para de enrolar! 🎉',
        'Quase lá! O universo tá gritando. Ouve! 🌈',
        'Para de fingir que não é. O grupo tá esperando o anúncio oficial. 📢',
        'Só falta o post no Instagram com arco-íris. 🏳️‍🌈✨',
      ],
    },
    {
      max: 101, emoji: '🏆👭',
      frases: [
        '100%! Rainha absoluta! Orgulhe-se! 🎊',
        'CONFIRMADA! Ícone lésbico do grupo! 👑🌈',
        '100% e sem arrependimento! Hall da fama! 🏆',
        'Lenda viva! O grupo inteiro te respeita! 👏🌈',
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct);

  await sock.sendMessage(jid, {
    text: [
      '?????????????????????????',
      `? ${faixa.emoji} LESBÔMETRO DE ${display}`,
      '?????????????????????????',
      `?? ${barra} *${pct}%*`,
      '?',
      `?? _${frase}_`,
      '?????????????????????????',
    ].join('\n'),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !aura
async function handleAura(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct = Math.floor(Math.random() * 101);

  let emoji, frase, barEmoji, imagemNome;
  if (pct <= 10)      { emoji = '💀'; frase = 'Aura MORTA! Nem Deus salva! 👹';          barEmoji = '🟥'; imagemNome = 'imageaura5.jpg'; }
  else if (pct <= 30) { emoji = '😈'; frase = 'Aura podre! Cheira mal daqui! 🤢';        barEmoji = '🟧'; imagemNome = 'imageaura8.jpg'; }
  else if (pct <= 50) { emoji = '😐'; frase = 'Aura neutra. Nem frio nem quente.';       barEmoji = '🟨'; imagemNome = 'imageaura4.jpg'; }
  else if (pct <= 70) { emoji = '🌿'; frase = 'Aura ok! Mas pode melhorar! 💪';          barEmoji = '🟩'; imagemNome = 'imageaura2.jpg'; }
  else if (pct <= 89) { emoji = '✨'; frase = 'Aura brilhante! Que energia boa! ☀️';     barEmoji = '🟩'; imagemNome = 'imageaura6.jpg'; }
  else if (pct <= 99) { emoji = '🌟'; frase = 'Aura ÉPICA! Ilumina qualquer sala! 🙌';   barEmoji = '🟦'; imagemNome = 'imageaura7.jpg'; }
  else                { emoji = '👼'; frase = 'AURA MÁXIMA! Santo(a) confirmado(a)! 🙏'; barEmoji = '🟦'; imagemNome = 'imageaura.jpg';  }

  const barra   = buildBar(pct, barEmoji);
  const display = mentionedJid ? nome : author;
  const caption = `${emoji} *AURA DE ${display.toUpperCase()}*\n\n${barra} *${pct}%*\n\n_${frase}_`;

  const imagemPath = path.join(__dirname, '../../../..', 'Audio-Image', imagemNome);
  console.log('📁 PATH AURA:', imagemPath);

  try {
    const imageBuffer = fs.readFileSync(imagemPath);
    await sock.sendMessage(jid, {
      image: imageBuffer,
      caption,
      mentions: mentionedJid ? [alvoJid] : [],
    }, { quoted: msg });
  } catch (error) {
    logError('handleAura', error, 'Imagem da aura indisponível; enviando versão em texto');
    // fallback sem imagem
    await sock.sendMessage(jid, {
      text: caption,
      mentions: mentionedJid ? [alvoJid] : [],
    }, { quoted: msg });
  }
}

// ─── !bucetudo
async function handleBucetudo(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct = Math.floor(Math.random() * 101);

  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 11,
      emoji: '🍑',
      frases: [
        `*${display}* mal tem nada, mas o que tem já chama atenção. 👀`,
        `Quase zero, *${display}*. Mas aquela calça justa no último domingo... 😏`,
        `*${display}* ainda tá no começo da jornada. Tem futuro. 🍑`,
        `Discreto(a) demais, *${display}*. A natureza foi econômica, mas com carinho. 😌`,
      ],
    },
    {
      max: 31,
      emoji: '🍑💦',
      frases: [
        `*${display}* tem alguma coisa ali, não é? O short ajuda bastante. 😂`,
        `Modesto(a), mas presente. *${display}* não precisa de muito pra chamar atenção. 😏`,
        `*${display}* tem o suficiente pra fazer alguém olhar duas vezes. 👀`,
        `Não é muito, mas *${display}* sabe usar bem o que tem. 💅`,
      ],
    },
    {
      max: 51,
      emoji: '🍑🔥',
      frases: [
        `Na média! *${display}* tá no padrão. Nem demais, nem de menos. 🍑`,
        `*${display}* é mediano(a), mas tudo depende da roupa certa. 😂`,
        `Meio a meio! *${display}* às vezes impressiona, às vezes não. Depende do dia. 😅`,
        `*${display}* tá bem no centro. 50% é honesto, o grupo concorda. 🔥`,
      ],
    },
    {
      max: 71,
      emoji: '🍑💎',
      frases: [
        `Acima da média! *${display}* tem motivo pra andar de cabeça erguida. 💎`,
        `*${display}* não é o centro das atenções à toa. A geometria favorece. 🍑`,
        `Considerável! *${display}* entra numa sala e a física muda. 😂`,
        `O grupo votou e *${display}* ficou acima da média por unanimidade. 🏆`,
      ],
    },
    {
      max: 90,
      emoji: '🍑👑',
      frases: [
        `IMPRESSIONANTE! *${display}* tá no top tier sem nem tentar. 👑`,
        `*${display}* caminha e o chão agradece. Que presença! 🍑🔥`,
        `Alto demais pra ignorar, *${display}*. Isso é um dom, não tem outro nome. 😏`,
        `*${display}* é a razão pela qual as calças jeans têm elástico. 💀👑`,
      ],
    },
    {
      max: 100,
      emoji: '🍑🏆',
      frases: [
        `LENDÁRIO(A)! *${display}* transcende o comum. Isso é patrimônio. 🏆`,
        `*${display}* chegou nos 99% e a gravidade fez hora extra hoje. 🍑✨`,
        `Quase 100%! *${display}* foi criado(a) por engenheiros ou foi sorte mesmo? 😂`,
        `*${display}* devia ter seguro. Um ativo desse tamanho precisa de proteção. 💅🏆`,
      ],
    },
    {
      max: 101,
      emoji: '🍑🎊👑',
      frases: [
        `100% BUCETUDO(A)! *${display}* é a referência absoluta do grupo. 🎊`,
        `MÁXIMO HISTÓRICO! *${display}* zerou o medidor e o algoritmo entrou em colapso. 🏆🍑`,
        `*${display}* chegou nos 100% e a física quântica pediu licença. 👑✨`,
        `100%! *${display}* não é uma pessoa, é um fenômeno da natureza. 🎉🍑👑`,
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct);

  await sock.sendMessage(jid, {
    text: montarCartaoMedidorBrincadeira({ emoji: faixa.emoji, titulo: 'BUCETÔMETRO', display, indicador: barra + ' *' + pct + '%*', frase }),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !frango
async function handleFrango(sock, msg, jid, author, content, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct = Math.floor(Math.random() * 101);
  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 21,
      emoji: '🦁',
      frases: [
        `*${display}* não tem nada de frango! Parte pra cima de qualquer coisa! 🔥`,
        `Zero franguice! *${display}* encararia o diabo de olho no olho. 😈`,
        `*${display}* ri na cara do perigo. Assustador. 🦁`,
        `Corajoso(a) demais! *${display}* faz desafio por esporte. Respeito total. 💪`,
      ],
    },
    {
      max: 41,
      emoji: '🐓',
      frases: [
        `*${display}* tem moral! Pouco frango, muito charme. 💪`,
        `Quase nada de franguice! *${display}* hesita às vezes, mas vai assim mesmo. 🐓`,
        `*${display}* pensa dois segundos antes de encarar, mas encarar enfrenta. Respeito. 😤`,
        `Baixo índice de frango! *${display}* sabe quando lutar e quando fugir. 😅`,
      ],
    },
    {
      max: 61,
      emoji: '🐔',
      frases: [
        `*${display}* é meio a meio! Corajoso(a) quando quer, frango quando convém. 😅`,
        `50/50! *${display}* enfrenta os desafios... pequenos. Os grandes, depende do dia. 🐔`,
        `*${display}* tem coragem seletiva. Funciona quando não tem público. 😂`,
        `Na metade! *${display}* toparia o desafio, mas precisava de um tempinho pra pensar. 🤔`,
      ],
    },
    {
      max: 81,
      emoji: '🐣',
      frases: [
        `*${display}* foge de desafio mais rápido que entrega de Uber na chuva! 😂`,
        `Bastante frango(a)! *${display}* viu o desafio e já tava planejando a desculpa. 🐣`,
        `*${display}* fica branco(a) de medo com qualquer coisa fora do roteiro. 💀`,
        `Alto nível de franguice! *${display}* pesquisou "como sair de uma situação" antes de responder. 😬`,
      ],
    },
    {
      max: 100,
      emoji: '🐥',
      frases: [
        `MUITO frango(a)! *${display}* tem medo da própria sombra em dia nublado! 💀`,
        `*${display}* levou susto com notificação de desconhecido. Frango clínico. 😭`,
        `Nível crítico! *${display}* foge antes do perigo aparecer. Reflexo de frango puro. 🐥`,
        `*${display}* assistiu o trailer do desafio e já desistiu. Impressionante. 😂`,
      ],
    },
    {
      max: 101,
      emoji: '🍗',
      frases: [
        `100% FRANGO! *${display}* virou nugget de tanto medo! Passado, empanado e frito! 😭`,
        `RECORDE HISTÓRICO! *${display}* é o maior frango que esse grupo já viu! 🏆🍗`,
        `*${display}* chegou nos 100%! Até o frango de granja ficou com vergonha. 💀`,
        `Máximo absoluto! *${display}* não é frango, é galinheiro inteiro! 🐔🐔🐔`,
      ],
    },
  ];

  faixas.forEach((faixaAtual, indice) => {
    faixaAtual.frases.push(...FRANGO_EXTRA[indice].map(frase => frase.replaceAll('{nome}', display)));
  });

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct, '🟨');
  const niveis = [
    'CORAGEM LENDÁRIA',
    'POUCA FRANGUICE',
    'CORAGEM EQUILIBRADA',
    'FRANGUICE ELEVADA',
    'FRANGO EM ALERTA',
    '100% FRANGO',
  ];
  const classificacao = niveis[faixas.indexOf(faixa)];

  await sock.sendMessage(jid, {
    text: montarCartaoJogo('🐔 *FRANGUÍMETRO*', [
      `👤 *Participante:* ${display}`,
      '',
      `${faixa.emoji} *Índice de franguice:* ${pct}%`,
      barra,
      `🏷️ *Classificação:* ${classificacao}`,
      '',
      `_${frase}_`,
      '',
      '_Medição aleatória para diversão. Não leve o resultado a sério._',
    ]),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !trans
async function handleTrans(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct     = Math.floor(Math.random() * 101);
  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 11,
      emoji: '🚹',
      frases: [
        `*${display}* cisgênero raiz! Nem cogita, nem questiona! 💁`,
        `*${display}* é tão cis que acha que gênero é só duas opções. 😐`,
        `Zero trans! *${display}* nunca parou pra pensar nisso um segundo. 🚹`,
        `*${display}* ouviu falar de identidade de gênero e mudou de assunto. 💁`,
      ],
    },
    {
      max: 31,
      emoji: '🌸',
      frases: [
        `*${display}* tem uma curiosidade escondida que nunca admitiu pra ninguém. 👀`,
        `Baixo, mas não zero! *${display}* já ficou na frente do espelho por tempo demais. 🌸`,
        `*${display}* disse "não é comigo isso" mas pesquisou no modo anônimo depois. 😏`,
        `Uma pontinha de curiosidade ali! *${display}* sabe do que estamos falando. 👀`,
      ],
    },
    {
      max: 51,
      emoji: '🌈',
      frases: [
        `*${display}* na metade! O armário tá entreaberto e a luz entrou. 😏`,
        `50/50! *${display}* já teve uns pensamentos que guardou bem guardados. 🌈`,
        `*${display}* tá no meio do caminho. A transformação tá acontecendo devagar. ✨`,
        `Metade do caminho! *${display}* sabe mais sobre si mesmo(a) do que conta. 😌`,
      ],
    },
    {
      max: 71,
      emoji: '💅',
      frases: [
        `*${display}* já entregou a vibe há muito tempo, o grupo só não falou ainda. ✨`,
        `Bastante trans! *${display}* tem uma energia que não passa despercebida. 💅`,
        `*${display}* já ensaiou esse papo mentalmente várias vezes. Chegou a hora. 🌟`,
        `A vibe de *${display}* já contou tudo antes mesmo de abrir a boca. 😏`,
      ],
    },
    {
      max: 90,
      emoji: '🦋',
      frases: [
        `*${display}* quase 100%! A transformação é inevitável, é só questão de tempo. 🌟`,
        `*${display}* tá com 80 e poucos% e ainda tenta fingir que não. O grupo vê tudo. 🦋`,
        `Quase lá! *${display}* só precisa de um empurrãozinho pra ser quem é de verdade. ✨`,
        `*${display}* tá na beira do penhasco da autenticidade. Pula logo! 🦋`,
      ],
    },
    {
      max: 100,
      emoji: '🏳️‍⚧️',
      frases: [
        `Praticamente confirmado(a)! *${display}*, para de enrolar e se assume! 🎉`,
        `99%! *${display}* só não assumiu porque ainda tá escolhendo o nome. 😂`,
        `*${display}* com 99%! O único 1% que falta é a coragem de falar em voz alta. 🏳️‍⚧️`,
        `*${display}* quase no topo! O grupo inteiro já sabe, só você ainda não disse. 🎊`,
      ],
    },
    {
      max: 101,
      emoji: '👑',
      frases: [
        `100% TRANS! *${display}* é rainha/rei absoluto(a)! Orgulhe-se! 🎊`,
        `MÁXIMO! *${display}* chegou no 100% e o armário virou pó! 👑`,
        `*${display}* zerou o transômetro! Lenda confirmada! O grupo aplaude! 👏🌈`,
        `100%! *${display}* não é do armário, é da passarela! 🎉👑`,
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct);

  await sock.sendMessage(jid, {
    text: [
      '?????????????????????????',
      `? ${faixa.emoji} TRANSÔMETRO DE ${display}`,
      '?????????????????????????',
      `?? ${barra} *${pct}%*`,
      '?',
      `?? _${frase}_`,
      '?????????????????????????',
    ].join('\n'),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !corno
const handleCorno = criarMedidor({
  emoji: '🦌',
  titulo: 'CORNÔMETRO',
  cor: '🟫',
  faixas: catalogo.handleCorno,
});

// ─── !gado
const handleGado = criarMedidor({
  emoji: '🐄',
  titulo: 'GADÔMETRO',
  cor: '🟤',
  faixas: catalogo.handleGado,
});

// ─── !peitudo
const handlePeitudo = criarMedidor({
  titulo: 'PEITÔMETRO',
  cor: '🟪',
  faixas: catalogo.handlePeitudo,
});

// ─── !pauzudo
async function handlePauzudo(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const cm      = Math.floor(Math.random() * 31) + 5;
  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 9,
      emoji: '🔍',
      frases: [
        `*${display}* precisa de lupa pra achar! Nem a ciência confirma a existência! 😭`,
        `*${display}* com ${cm}cm! O microscópio tá disponível se precisar. 🔬`,
        `Pequeno mas honesto! *${display}* carrega com dignidade o que a natureza deu. 😅`,
        `*${display}* com ${cm}cm! Dizem que o que importa é a technique. Dizem. 😬`,
      ],
    },
    {
      max: 13,
      emoji: '🌭',
      frases: [
        `*${display}* com ${cm}cm! Modesto, mas presente e funcionando! 😅`,
        `*${display}* na faixa do razoável! Sem vergonha, sem ostentação. 🌭`,
        `${cm}cm pra *${display}*! Cumpre o papel com dedicação. 😄`,
        `*${display}* não impressiona no papel, mas dizem que ao vivo é melhor. 🌭`,
      ],
    },
    {
      max: 17,
      emoji: '🍌',
      frases: [
        `*${display}* com ${cm}cm! Na média nacional, sem reclamações registradas! 🍌`,
        `${cm}cm! *${display}* tá exatamente onde a estatística esperava. Confiável. 😌`,
        `*${display}* na curva normal! Nem surpreende nem decepciona. Sólido. 🍌`,
        `${cm}cm pra *${display}*! A média existe por causa de pessoas assim. 😄`,
      ],
    },
    {
      max: 22,
      emoji: '🥖',
      frases: [
        `*${display}* com ${cm}cm! Acima da média e o pessoal do grupo já comentou! 😏`,
        `${cm}cm! *${display}* tá bem servido(a) e sabe disso. 🥖`,
        `*${display}* acima da concorrência com ${cm}cm! Sem precisar anunciar. 😏`,
        `${cm}cm pra *${display}*! A natureza foi um pouco mais generosa aqui. 👌`,
      ],
    },
    {
      max: 28,
      emoji: '🏗️',
      frases: [
        `ABSURDO! *${display}* com ${cm}cm! A natureza foi muito generosa demais! 🙌`,
        `*${display}* chegou nos ${cm}cm! Isso é quase problema logístico. 😂`,
        `${cm}cm! *${display}* precisa de aviso prévio antes de entrar em qualquer lugar. 😅`,
        `*${display}* com ${cm}cm! A física newtoniana precisa ser revisada. 🏗️`,
      ],
    },
    {
      max: 34,
      emoji: '☠️',
      frases: [
        `*${display}* com ${cm}cm! Nível lendário! Precisa de licença especial pra circular! 💀`,
        `${cm}cm! *${display}* virou mito urbano! O grupo vai contar isso pra netos! 😱`,
        `*${display}* com ${cm}cm! Isso é patrimônio, não é órgão. ☠️`,
        `${cm}cm! *${display}* deveria pagar IPTU por isso. Ocupa área demais. 💀`,
      ],
    },
    {
      max: 999,
      emoji: '🏆',
      frases: [
        `*${display}* com ${cm}cm! Entrou pro hall da fama da humanidade! 🎊`,
        `${cm}cm! *${display}* é fenômeno da natureza! A ciência quer estudar! 🏆`,
        `*${display}* com ${cm}cm! Isso não é biologia, isso é arquitetura! 🎊`,
        `${cm}cm pra *${display}*! Lenda confirmada. O grupo nunca mais vai ser o mesmo. 👑`,
      ],
    },
  ];

  const faixa = faixas.find(f => cm < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(Math.round((cm / 35) * 100), '🟦');

  await sock.sendMessage(jid, {
    text: montarCartaoMedidorBrincadeira({ emoji: faixa.emoji, titulo: 'PAUZÔMETRO', display, indicador: barra + ' *' + cm + ' cm*', frase }),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !bundudo
const handleBundudo = criarMedidor({
  emoji: '🍑',
  titulo: 'BUNDÔMETRO',
  cor: '🟤',
  faixas: catalogo.handleBundudo,
});

// ─── !gordo
async function handleGordo(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = mentionedJid ? nome : author;

  const kg = Math.floor(Math.random() * 271) + 30; // 30kg até 300kg

  const faixas = [
    {
      max: 50,
      emoji: '🥢',
      frases: [
        `*${display}* com apenas *${kg}kg*! Some de vista se ficar de lado! 😭`,
        `*${display}* tão magro(a) que o vento leva! ${kg}kg é quase invisível! 😱`,
        `${kg}kg! *${display}* é basicamente esqueleto com pele fina. Come alguma coisa! 😭`,
        `*${display}* tão fino(a) que escorrega pelo ralo com ${kg}kg. Alguém chama o SAMU. 💀`,
      ],
    },
    {
      max: 70,
      emoji: '🥗',
      frases: [
        `*${display}* com ${kg}kg! Fitness total! Provavelmente conta caloria e dorme cedo. 🏃`,
        `${kg}kg! *${display}* na linha! Aquele tipo que lê rótulo de tudo antes de comer. 🥗`,
        `*${display}* com ${kg}kg! Magro(a) e saudável, chato(a) na mesa mas bonito(a) no espelho. 😂`,
        `${kg}kg! *${display}* treina, come clean e julga o resto do grupo em silêncio. 🥗`,
      ],
    },
    {
      max: 90,
      emoji: '🍔',
      frases: [
        `*${display}* com ${kg}kg! Na média! Come bem, sem exagero, sem culpa. Equilíbrio raro. 🍔`,
        `${kg}kg! *${display}* faz dieta segunda-feira e esquece na terça. Humano. 😄`,
        `*${display}* com ${kg}kg! Tem um relacionamento complicado com a balança. 😅`,
        `${kg}kg! Semana que conta caloria, fim de semana que esquece tudo. Clássico *${display}*. 😂`,
      ],
    },
    {
      max: 110,
      emoji: '🍕',
      frases: [
        `*${display}* com ${kg}kg! O rodízio já chama pelo nome! 😏`,
        `${kg}kg! A calça tá apertando mas ainda fecha. *${display}* na luta. 🍕`,
        `*${display}* tá engordando com classe! ${kg}kg com charme. 😄`,
        `${kg}kg! O garçom do rodízio já reconhece *${display}* de longe. Frequência suspeita. 😂`,
      ],
    },
    {
      max: 140,
      emoji: '🌮',
      frases: [
        `*${display}* com ${kg}kg! Gorducho(a) gostoso(a)! Cheinho(a) de vida e sem remorso! 🤭`,
        `${kg}kg! O buffet já reserva um espaço especial pra *${display}*. 😂`,
        `*${display}* com ${kg}kg! Aquela gordura boa, de quem curte a vida. 🌮`,
        `${kg}kg! *${display}* tem mais pra amar! O grupo concorda por unanimidade. 🤭`,
      ],
    },
    {
      max: 200,
      emoji: '🐘',
      frases: [
        `*${display}* com ${kg}kg! Bota o buffet no prejuízo toda vez que aparece! 💀`,
        `${kg}kg! A cadeira faz uma oração antes de receber *${display}*. 😭`,
        `*${display}* com ${kg}kg! O elevador já pediu reforço estrutural. 💀`,
        `${kg}kg! A silhueta de *${display}* já tem CEP próprio. Imponente. 😂`,
      ],
    },
    {
      max: 999,
      emoji: '🏆',
      frases: [
        `*${display}* com ABSURDOS ${kg}kg! Lenda dos rodízios! Patrimônio da culinária! 🎊`,
        `${kg}kg! A balança de *${display}* pediu demissão e foi embora. 🏆`,
        `*${display}* com ${kg}kg! Tem mesa cativa em todo restaurante da cidade. 🎊`,
        `${kg}kg! *${display}* não entra no quarto, o quarto é que se abre pra receber. 😂👑`,
      ],
    },
  ];

  const faixa = faixas.find(f => kg < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];

  await sock.sendMessage(jid, {
    text: montarCartaoMedidorBrincadeira({ emoji: faixa.emoji, titulo: 'GORDÔMETRO', display, indicador: '⚖️ *' + kg + ' kg*', frase }),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !cuzudo
const handleCuzudo = criarMedidor({
  titulo: 'CUZÔMETRO',
  cor: '🟥',
  faixas: catalogo.handleCuzudo,
});

module.exports = {
  handleGay,
  handleHetero,
  handleLesbica,
  handleAura,
  handleBucetudo,
  handleFrango,
  handleTrans,
  handleCorno,
  handleGado,
  handlePeitudo,
  handlePauzudo,
  handleBundudo,
  handleGordo,
  handleCuzudo,
};
