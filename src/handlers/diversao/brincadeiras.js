// ─── Helpers
const fs   = require('fs');
const path = require('path');
const { buscarTabelaCBF } = require('./brasileirao-cbf');
const { resolveDisplayName, sameWhatsAppIdentity, getAlternateSenderJids, getParticipantJids } = require('../../utils/identity');
const { logError } = require('../../utils/logging');
const { CANTADAS_EXTRAS } = require('./cantadas');
const MORTES_ADICIONAIS = require('./brincadeiras-mortes');
const { EU_NUNCA } = require('./brincadeiras-eununca');
const { VERDADES } = require('./brincadeiras-verdades');
const { DESAFIOS } = require('./brincadeiras-desafios');
const {
  PODRE_EXTRA,
  FRANGO_EXTRA,
  FORTUNAS_EXTRA,
  SORTE_EXTRA,
  MIMICAS_EXTRA,
  PREVISOES_EXTRA,
  SEGREDOS_EXTRA,
} = require('./brincadeiras-extra');
const { ANIMAIS_EXTRA } = require('./brincadeiras-animais-extra');
const { montarCartaoJogo } = require('./cartao-jogo');
const { TIROS_EXTRA } = require('./tiro-extra');
const { formatarClassificacaoBrasileirao } = require('./brasileirao-format');
const { formatarCartaoTicoOrnamentado } = require('../../utils/mensagens');
const { formatarDataHora } = require('../../utils/tempo');
const { FRASES_TAPA } = require('./tapa-frases');
const { FRASES_MATAR } = require('./matar-frases');
const { MALDICOES_EXTRA } = require('./maldizer-extra');
const { enviarMensagemSemCartao } = require('./tico-ui');
const {
  FALTAS_EXTRA,
  BATER_FALTA_EXTRA,
  PPT_EXTRA,
  OITO_BALL_EXTRA,
  DADO_EXTRA,
  MOEDA_EXTRA,
} = require('./brincadeiras-futebol-extra');

async function getAlvo(contextInfo, senderJid, contactNames, sock) {
  const mentionedJid = contextInfo?.mentionedJid?.[0] || null;
  const alvoJid = mentionedJid || senderJid;
  const nome = await resolveDisplayName(alvoJid, sock, contactNames);
  return { alvoJid, mentionedJid, nome };
}

const VIDEO_TAPA_PATH = path.resolve(__dirname, '../../../Audio-Image/tapa.mp4');

async function handleTapa(sock, msg, content, jid, author, contactNames = {}) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid?.find(value =>
    typeof value === 'string' && value.includes('@')
  ) || null;
  const repliedJid = contextInfo?.quotedMessage && typeof contextInfo.participant === 'string'
    ? contextInfo.participant
    : null;
  const alvoJid = mentionedJid || repliedJid;

  if (!alvoJid) {
    await sock.sendMessage(jid, {
      text: [
        '⚠️ *COMO USAR O /TAPA*',
        '',
        'Responda à mensagem de alguém com */tapa* ou marque a pessoa na mensagem.',
        '',
        '*Exemplos:*',
        '• Responda à mensagem: /tapa',
        '• Marque alguém: /tapa @pessoa',
      ].join('\n'),
    }, { quoted: msg });
    return;
  }

  const nomeAutor = String(author || 'Alguém').replace(/[*_]/g, '').trim() || 'Alguém';
  const reacao = FRASES_TAPA[Math.floor(Math.random() * FRASES_TAPA.length)];
  const idMencionado = String(alvoJid).split('@')[0].split(':')[0];

  const caption = formatarCartaoTicoOrnamentado('👋 TAPA', [
    '🥊 *' + nomeAutor + '* deu um tapa em @' + idMencionado + '!',
    '',
    reacao,
  ]);

  if (!fs.existsSync(VIDEO_TAPA_PATH)) {
    throw new Error('[tapa] Vídeo não encontrado: ' + VIDEO_TAPA_PATH);
  }

  await sock.sendMessage(jid, {
    video: fs.readFileSync(VIDEO_TAPA_PATH),
    mimetype: 'video/mp4',
    caption,
    mentions: [alvoJid],
  }, { quoted: msg });
}

async function handleMatar(sock, msg, content, jid, author) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid?.find(value =>
    typeof value === 'string' && value.includes('@')
  ) || null;
  const repliedJid = contextInfo?.quotedMessage && typeof contextInfo.participant === 'string'
    ? contextInfo.participant
    : null;
  const alvoJid = mentionedJid || repliedJid;

  if (!alvoJid) {
    await sock.sendMessage(jid, {
      text: [
        '⚠️ *COMO USAR O /MATAR*',
        '',
        'Responda à mensagem de alguém com */matar* ou marque a pessoa na mensagem.',
        '',
        '*Exemplos:*',
        '• Responda à mensagem: /matar',
        '• Marque alguém: /matar @pessoa',
      ].join('\n'),
    }, { quoted: msg });
    return;
  }

  const nomeAutor = String(author || 'Alguém').replace(/[*_]/g, '').trim() || 'Alguém';
  const idMencionado = String(alvoJid).split('@')[0].split(':')[0];
  const reacao = FRASES_MATAR[Math.floor(Math.random() * FRASES_MATAR.length)];

  const texto = formatarCartaoTicoOrnamentado('💀 MATAR', [
    '🎭 *' + nomeAutor + '* matou @' + idMencionado + ' numa cena de comédia!',
    '',
    reacao,
    '',
    '_Cena fictícia de brincadeira. Ninguém foi ferido._',
  ]);

  await sock.sendMessage(jid, {
    text: texto,
    mentions: [alvoJid],
  }, { quoted: msg });
}

function isGroupChat(jid) {
  return typeof jid === 'string' && jid.endsWith('@g.us');
}

async function avisarSeSomenteGrupo(sock, msg, jid, comando, motivo) {
  if (isGroupChat(jid)) return false;

  await sock.sendMessage(jid, {
    text: `👥 *${comando} — disponível apenas em grupos*\n\n${motivo}\n\nAdicione o Tico a um grupo e use o comando lá para começar a brincadeira.`,
  }, { quoted: msg });
  return true;
}

function buildBar(pct, emoji = '🟩') {
  const filled = Math.round(pct / 10);
  return emoji.repeat(filled) + '⬜'.repeat(10 - filled);
}

// ─── !gay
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

  const imagemPath = path.join(__dirname, '..', '..', '..', 'Audio-Image', imagemNome);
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

// ─── !dado
async function handleDado(sock, msg, jid, caption) {
  const lados = parseInt(caption?.trim()) || 6;
  if (lados < 2 || lados > 100) {
    await sock.sendMessage(jid, {
      text: '⚠️ Número de lados inválido! Use entre 2 e 100.\nExemplo: *!dado 20*',
    }, { quoted: msg });
    return;
  }
  const resultado = Math.floor(Math.random() * lados) + 1;
  const comentario = DADO_EXTRA[Math.floor(Math.random() * DADO_EXTRA.length)]
    .replaceAll('{resultado}', String(resultado))
    .replaceAll('{lados}', String(lados));
  await sock.sendMessage(jid, {
    text: montarCartaoJogo('🎲 *RESULTADO DO DADO*', [
      `🎯 *Dado utilizado:* D${lados}`,
      `🏆 *Resultado:* ${resultado}`,
      '',
      comentario,
    ]),
  }, { quoted: msg });
}

function montarCartaoMedidorBrincadeira({ emoji, titulo, display, indicador, frase }) {
  return [
    '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┓',
    '┋ ' + emoji + ' ' + titulo + ' DE ' + display,
    '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┛',
    '┋• ' + indicador,
    '┋',
    '┋• _' + frase + '_',
    '┋━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join(String.fromCharCode(10));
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

// ─── !moeda
async function handleMoeda(sock, msg, jid) {
  const caiuCara = Math.random() < 0.5;
  const resultado = caiuCara ? '🟡 Cara' : '⚪ Coroa';
  const banco = caiuCara ? MOEDA_EXTRA.cara : MOEDA_EXTRA.coroa;
  const comentario = banco[Math.floor(Math.random() * banco.length)];

  await sock.sendMessage(jid, {
    text: montarCartaoJogo('🪙 *CARA OU COROA*', [
      `🎯 *Resultado:* ${resultado}`,
      '',
      comentario,
    ]),
  }, { quoted: msg });
}

// ─── !8ball
async function handle8ball(sock, msg, jid, caption) {
  if (!caption?.trim()) {
    await sock.sendMessage(jid, {
      text: '⚠️ Faz uma pergunta!\nExemplo: *!8ball Vou passar na prova?*',
    }, { quoted: msg });
    return;
  }

  const respostas = [
    // ✅ Sim
    '✅ Sim, com certeza!',
    '✅ Sem dúvida nenhuma!',
    '✅ Muito provável!',
    '✅ Pode apostar que sim!',
    '✅ O universo confirma: sim!',
    '✅ Tá escrito nas estrelas. Vai acontecer!',
    '✅ Com toda certeza do mundo!',
    '✅ Sim! Não perde tempo e vai lá!',
    '✅ A bola 8 diz: ACONTECE!',
    '✅ Favorável. Vai em frente sem medo!',

    // 🤔 Talvez
    '🤔 Talvez... vai saber.',
    '🤔 Pergunte novamente mais tarde.',
    '🤔 Quem sabe? O futuro é incerto.',
    '🤔 As forças do universo estão confusas.',
    '🤔 Depende de você. A bola não garante nada.',
    '🤔 Nem sim, nem não. O destino é preguiçoso hoje.',
    '🤔 As energias cósmicas estão indecisas. Tenta de novo.',
    '🤔 Possível, mas não garantido. Segura a ansiedade.',
    '🤔 A resposta existe, mas a bola não tá com vontade de dar.',
    '🤔 Cinquenta por cento pra cada lado. Cara ou coroa?',

    // ❌ Não
    '❌ Não, definitivamente não.',
    '❌ Não é provável.',
    '❌ Esqueça essa ideia.',
    '❌ As estrelas dizem que não.',
    '❌ Jamais. Nem tenta.',
    '❌ A bola 8 ri da sua pergunta. Não vai rolar.',
    '❌ Não acontece nem em universo paralelo.',
    '❌ Pode tirar o cavalinho da chuva.',
    '❌ O destino disse não e bateu a porta na sua cara.',
    '❌ Nem com muita fé isso vai funcionar.',
  ];

  const bancoCompleto = [
    ...respostas,
    ...OITO_BALL_EXTRA.sim,
    ...OITO_BALL_EXTRA.talvez,
    ...OITO_BALL_EXTRA.nao,
  ];
  const resp = bancoCompleto[Math.floor(Math.random() * bancoCompleto.length)];
  await sock.sendMessage(jid, {
    text: montarCartaoJogo('🎱 *BOLA 8 MÁGICA*', [
      `❓ *Pergunta:* ${caption.trim()}`,
      '',
      `🔮 *Resposta:* ${resp}`,
      '',
      '_Resposta aleatória para entretenimento; não use como orientação para decisões importantes._',
    ]),
  }, { quoted: msg });
}

// ─── !ship
async function handleShip(sock, msg, content, jid, contactNames) {
  if (await avisarSeSomenteGrupo(sock, msg, jid, '/ship', 'Esta brincadeira precisa de duas pessoas diferentes marcadas na mesma mensagem.')) return;

  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const mencionados = contextInfo?.mentionedJid || [];

  if (mencionados.length < 2) {
    await sock.sendMessage(jid, {
      text:
        '💘 *CENTRAL DO SHIP* 💘\n\n' +
        'Para criar uma análise, marque *duas pessoas diferentes*.\n\n' +
        '📊 O Tico vai gerar uma porcentagem de compatibilidade, classificação, química, sintonia e um veredito do Cupido.\n\n' +
        '*Exemplo:* !ship @fulano @ciclano\n\n' +
        '_Cada resultado é aleatório e feito apenas para diversão._',
    }, { quoted: msg });
    return;
  }

  const [jid1, jid2] = mencionados;
  const mesmaIdentidade = jid1 === jid2 || (
    (String(jid1).endsWith('@lid') || String(jid2).endsWith('@lid')) &&
    await sameWhatsAppIdentity(jid1, jid2, sock)
  );
  if (mesmaIdentidade) {
    await sock.sendMessage(jid, {
      text: '😂 O Cupido precisa de duas pessoas diferentes! Marque dois participantes para criar o ship.',
    }, { quoted: msg });
    return;
  }

  const [nome1, nome2] = await Promise.all([
    resolveDisplayName(jid1, sock, contactNames),
    resolveDisplayName(jid2, sock, contactNames),
  ]);

  const metade1 = nome1.slice(0, Math.ceil(nome1.length / 2));
  const metade2 = nome2.slice(Math.floor(nome2.length / 2));
  const nomeShip = (metade1 + metade2).toLowerCase();

  const pct = Math.floor(Math.random() * 101);
  const barra = buildBar(pct, '💘');

  const faixas = [
    {
      max: 10,
      emoji: '💀',
      nivel: 'Conexão quase impossível',
      quimica: 'Nenhuma faísca detectada ⚡',
      sintonia: 'Os sinais estão completamente desencontrados 📡',
      potencial: 'Muito baixo — talvez seja melhor começar pela amizade.',
      frases: [
        'Nem em universo paralelo... é um desastre total!',
        'A bola 8 chorou de pena. Não vai rolar jamais.',
        'Incompatíveis no nível molecular. Esquece.',
        'O próprio Cupido jogou o arco fora ao ver esse ship.',
        'O destino tentou cruzar os caminhos, mas mudou de ideia no último segundo.',
        'Até os algoritmos desistiram de encontrar um ponto em comum.',
      ],
      analises: [
        'O Cupido analisou os sinais e encontrou mais desencontros do que afinidades.',
        'A combinação parece precisar de um milagre, três conselhos e uma boa conversa.',
        'Os dois podem até se dar bem, mas o romance ainda está muito distante.',
      ],
      conselhos: [
        'Sem pressão: uma boa amizade já pode ser um ótimo começo.',
        'Não forcem o destino. Deixem a convivência falar mais alto.',
        'O Cupido recomenda paciência e expectativas bem baixas.',
      ],
    },
    {
      max: 25,
      emoji: '😬',
      nivel: 'Dupla improvável',
      quimica: 'Faísca tímida e instável ✨',
      sintonia: 'Poucos pontos em comum por enquanto 🎧',
      potencial: 'Baixo — seria preciso bastante entrosamento.',
      frases: [
        'Muito difícil... melhor nem tentar!',
        'Tem mais chance de cair um raio. Desiste.',
        'Seria necessário um milagre. E milagres são raros.',
        'O grupo torce, mas a matemática diz não.',
        'O Cupido está fazendo hora extra para tentar entender essa combinação.',
        'Pode existir uma história aqui, mas o primeiro capítulo está complicado.',
      ],
      analises: [
        'A compatibilidade é baixa, mas ainda existe espaço para surpresas.',
        'A dupla parece seguir ritmos diferentes e precisaria encontrar um meio-termo.',
        'Os sinais são tímidos; falta descobrir se existe interesse dos dois lados.',
      ],
      conselhos: [
        'Uma conversa sincera vale mais do que qualquer porcentagem.',
        'Comecem sem pressa e descubram o que realmente têm em comum.',
        'O Cupido sugere não confundir curiosidade com paixão.',
      ],
    },
    {
      max: 40,
      emoji: '🤷',
      nivel: 'Amizade em potencial',
      quimica: 'Alguns sinais de química 🔎',
      sintonia: 'Entrosamento moderado 🤝',
      potencial: 'Moderado — a amizade parece mais promissora que o romance.',
      frases: [
        'Tem mais chance de virar amizade do que namoro.',
        'Dá para ser colega de trabalho no máximo.',
        'Nada de mais. Talvez uns dois dias de conversa.',
        'Ship fraquinho. Existe esperança, mas pouca.',
        'O Cupido vê uma possibilidade, mas não está comprando as alianças ainda.',
        'Pode dar certo como dupla, desde que ninguém apresse as coisas.',
      ],
      analises: [
        'Existe alguma afinidade, mas ela ainda não se transformou em química romântica.',
        'A dupla pode funcionar muito bem na amizade e surpreender com o tempo.',
        'Há pontos em comum, porém ainda falta aquela conexão especial.',
      ],
      conselhos: [
        'Invistam em boas conversas e deixem a afinidade crescer naturalmente.',
        'Não pulem etapas: conheçam um ao outro primeiro.',
        'O Cupido recomenda um rolê de amigos antes de qualquer declaração.',
      ],
    },
    {
      max: 55,
      emoji: '🤝',
      nivel: 'Sintonia em construção',
      quimica: 'Química equilibrada 💫',
      sintonia: 'Boa possibilidade de conversa 🗣️',
      potencial: 'Intermediário — depende da dedicação dos dois.',
      frases: [
        'Uma amizade improvável, mas possível!',
        'Pode rolar algo, mas alguém vai ter que se esforçar muito.',
        'Na média. Com dedicação pode evoluir!',
        'Nem ótimo, nem ruim. Depende da vibe do dia.',
        'O resultado ficou no meio-termo: o Cupido não aprova nem reprova.',
        'A história pode começar devagar e ganhar força com o tempo.',
      ],
      analises: [
        'A dupla tem uma base razoável e pode desenvolver uma conexão mais forte.',
        'Existe equilíbrio entre os dois, mas ainda falta um pouco de ousadia.',
        'A compatibilidade está aberta: pequenas atitudes podem mudar o rumo da história.',
      ],
      conselhos: [
        'Se houver interesse, demonstrem com respeito e sem joguinhos.',
        'Uma boa conversa pode revelar muito mais do que este teste.',
        'O Cupido recomenda dar uma chance ao diálogo.',
      ],
    },
    {
      max: 70,
      emoji: '👀',
      nivel: 'Clima promissor',
      quimica: 'Faísca bem visível 🔥',
      sintonia: 'Boa sintonia e troca de energia 🎶',
      potencial: 'Bom — há espaço para algo especial.',
      frases: [
        'Esse ship tem potencial! Alguém incentiva!',
        'Tem algo aí. Só falta o empurrãozinho certo.',
        'A faísca existe. Alguém precisa soprar.',
        'O grupo já está vendo o que eles ainda não perceberam.',
        'O Cupido está observando de perto. Essa dupla merece atenção!',
        'A combinação tem tudo para render boas histórias.',
      ],
      analises: [
        'Os sinais são positivos e a dupla parece ter bastante coisa em comum.',
        'A química está aparecendo; agora falta descobrir se a sintonia é recíproca.',
        'Existe potencial para transformar uma boa conexão em algo maior.',
      ],
      conselhos: [
        'Não deixem a timidez atrapalhar uma boa oportunidade.',
        'Se o interesse for mútuo, um convite pode ser o próximo passo.',
        'O Cupido recomenda investir em momentos juntos.',
      ],
    },
    {
      max: 85,
      emoji: '🔥',
      nivel: 'Casal de respeito',
      quimica: 'Química intensa ❤️‍🔥',
      sintonia: 'Sintonia acima da média 🎯',
      potencial: 'Muito bom — combinação forte.',
      frases: [
        'Está pegando fogo esse ship! Vai em frente!',
        'Quente demais! Só falta oficializar!',
        'Combinação explosiva. O grupo aprova com entusiasmo.',
        'Deu match nos astros. Não desperdicem isso!',
        'O Cupido já está separando as melhores músicas para a história.',
        'Essa dupla tem presença, energia e um potencial enorme.',
      ],
      analises: [
        'A combinação apresenta sinais fortes de afinidade e interesse.',
        'A dupla parece se complementar e tem boas chances de se entender.',
        'O nível de sintonia é alto; o próximo passo depende dos envolvidos.',
      ],
      conselhos: [
        'Aproveitem a conexão, mas mantenham sempre o respeito e a sinceridade.',
        'Uma iniciativa na hora certa pode transformar o clima em algo real.',
        'O Cupido recomenda não deixar uma boa oportunidade passar.',
      ],
    },
    {
      max: 95,
      emoji: '💍',
      nivel: 'Quase almas gêmeas',
      quimica: 'Química de cinema 🎬',
      sintonia: 'Sintonia quase perfeita 💞',
      potencial: 'Altíssimo — o grupo já pode começar a torcer.',
      frases: [
        'SHIP CONFIRMADO! Alguém avisa logo!',
        'Isso é praticamente um noivado. Falta só o anel.',
        'Nível casamento civil. O cartório está esperando.',
        'O universo inteiro torce por esse casal. Não decepcionem!',
        'O Cupido está sorrindo: essa combinação é especial.',
        'Se depender da torcida do grupo, esse casal já está formado.',
      ],
      analises: [
        'A afinidade é muito alta e a dupla parece combinar em vários aspectos.',
        'O resultado aponta para uma conexão marcante e cheia de possibilidades.',
        'Os sinais são fortes: existe uma boa chance de essa dupla render uma história bonita.',
      ],
      conselhos: [
        'Valorizem a conexão e conversem abertamente sobre o que sentem.',
        'O Cupido recomenda coragem, carinho e reciprocidade.',
        'Está na hora de descobrir se a sintonia do teste também existe fora dele.',
      ],
    },
    {
      max: 101,
      emoji: '👑',
      nivel: 'Almas gêmeas lendárias',
      quimica: 'Química máxima — faíscas por todos os lados 💥',
      sintonia: 'Sintonia de outro universo 🌌',
      potencial: 'Extraordinário — o Cupido está de pé aplaudindo.',
      frases: [
        'AMOR PERFEITO! Feitos um para o outro! 🌹',
        'ALMAS GÊMEAS CONFIRMADAS! Isso é raro demais!',
        'Nível épico! Esse ship vai entrar para a história do grupo!',
        '100%! O destino já escolheu. É inevitável. 💫',
        'O Cupido pediu férias: encontrou a combinação perfeita!',
        'Até as estrelas parecem estar torcendo por essa dupla. ✨',
      ],
      analises: [
        'A análise fictícia encontrou uma combinação extraordinária em todos os aspectos.',
        'A dupla alcançou o topo do medidor: o Cupido não tem mais nada a acrescentar.',
        'É o tipo de resultado que vira assunto no grupo por muito tempo.',
      ],
      conselhos: [
        'Se existir interesse dos dois lados, não tenham medo de demonstrar.',
        'Cuidem da conexão com carinho, respeito e reciprocidade.',
        'O Cupido recomenda guardar este resultado para a história do casal.',
      ],
    },
  ];

  const faixa = faixas.find(item => pct < item.max);
  const escolher = lista => lista[Math.floor(Math.random() * lista.length)];
  const comentario = escolher(faixa.frases);
  const analise = escolher(faixa.analises);
  const conselho = escolher(faixa.conselhos);

  await sock.sendMessage(jid, {
    text:
      '💘 *RELATÓRIO DE COMPATIBILIDADE* 💘\n\n' +
      '👥 *Dupla analisada:* *' + nome1 + '* 💞 *' + nome2 + '*\n' +
      '🏷️ *Nome do ship:* _' + nomeShip + '_\n\n' +
      '📊 *Compatibilidade:* *' + pct + '%*\n' +
      barra + '\n\n' +
      '🏆 *Classificação:* ' + faixa.emoji + ' ' + faixa.nivel + '\n' +
      '🔥 *Química:* ' + faixa.quimica + '\n' +
      '🗣️ *Sintonia:* ' + faixa.sintonia + '\n' +
      '🚀 *Potencial:* ' + faixa.potencial + '\n\n' +
      '🧠 *Análise do Cupido:*\n_' + analise + '_\n\n' +
      '💬 *Veredito:* _' + comentario + '_\n\n' +
      '💌 *Conselho do Cupido:*\n_' + conselho + '_\n\n' +
      '_Resultado aleatório, criado apenas para diversão. O Cupido não é responsável por declarações inesperadas._',
    mentions: [jid1, jid2],
  }, { quoted: msg });
}

// ─── !rolar
async function handleRolar(sock, msg, content, jid, author) {
  const caption =
    content?.extendedTextMessage?.text ||
    content?.conversation ||
    '';

  const args = caption.trim().split(/\s+/).slice(1);

  let min = 1, max = 100;
  if (args.length === 1 && !isNaN(args[0]))                              max = parseInt(args[0]);
  else if (args.length === 2 && !isNaN(args[0]) && !isNaN(args[1])) { min = parseInt(args[0]); max = parseInt(args[1]); }

  if (min >= max || max - min > 1_000_000) {
    await sock.sendMessage(jid, {
      text: '⚠️ Intervalo inválido!\nExemplos: *!rolar 50* | *!rolar 1 100*',
    }, { quoted: msg });
    return;
  }

  const resultado = Math.floor(Math.random() * (max - min + 1)) + min;
  await sock.sendMessage(jid, {
    text: `🎲 *${author}* rolou entre *${min}* e *${max}*:\n\n➡️ *${resultado}*`,
  }, { quoted: msg });
}

// ─── !xingar ──────────────────────────────────────────────────────────────────
async function handleXingar(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = mentionedJid ? nome : author;

    const xingamentos = [
  // 🍑 Picantes mas engraçados
  'Viado sem graça! 🏳️‍🌈',
  'Corno feliz! 🦌',
  'Arrombado(a) de primeira viagem! 🚪',
  'Filho(a) de uma égua! 🐴',
  'Bosta embrulhada em celofane! 🎁',
  'Otário(a) com diploma! 🎓',
  'Porra nenhuma em forma humana! 💀',
  'Cu de frango assado! 🍗',
  'Merda com perna! 💩',
  'Inútil até pra encher linguiça! 🌭',
  'Babaca de carteirinha! 💳',
  'Idiota com WiFi! 📶',
  'Bundão com autoestima! 🍑',
  'Trouxa graduado(a)! 🎓',
  'Palhaço(a) sem circo! 🤡',
  'Lixo com pretensão! 🗑️',
  'Cretino(a) de luxo! 💎',
  'Imbecil com charme! ✨',
  'Retardado(a) funcional! 🧠',
  'Bocó com celular novo! 📱',
  'Pateta profissional! 🤪',
  'Panaca com aspirações! 🚀',
  'Zé mané evoluído! 🦧',
  'Energúmeno(a) simpático(a)! 😊',
  'Jumento(a) alfabetizado(a)! 🫏',
  'Animal irracional com conta no Insta! 🐒',
  'Desgraçado(a) querido(a)! 🥰',
  'Vagabundo(a) com horário! ⏰',
  'Lazarento(a) cheiroso(a)! 🌸',
  'Safado(a) sem coragem! 😏',
];


  const xingamento = xingamentos[Math.floor(Math.random() * xingamentos.length)];

  await sock.sendMessage(jid, {
    text:
      `🤬 *${display.toUpperCase()}*, você é um(a):\n\n` +
      `*${xingamento}*\n\n` +
      `_Só na brincadeira, não leva a sério! 😂_`,
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !elogio ──────────────────────────────────────────────────────────────────
async function handleElogio(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = mentionedJid ? nome : author;

  const elogios = [
    { emoji: '🌟', texto: 'Uma das pessoas mais incríveis que já conheci!' },
    { emoji: '💡', texto: 'Tem uma inteligência que impressiona todo mundo.' },
    { emoji: '😄', texto: 'Seu sorriso ilumina qualquer ambiente!' },
    { emoji: '💪', texto: 'Tem uma força interior que poucos possuem.' },
    { emoji: '🎨', texto: 'Criativo(a) de um jeito que ninguém consegue copiar.' },
    { emoji: '❤️', texto: 'Uma das pessoas mais generosas que existem.' },
    { emoji: '🚀', texto: 'Vai longe! O sucesso é inevitável pra você.' },
    { emoji: '🌈', texto: 'Alegra o dia de todos ao redor simplesmente existindo.' },
    { emoji: '🧠', texto: 'Resolve qualquer problema com uma facilidade absurda.' },
    { emoji: '🎯', texto: 'Quando foca em algo, não tem quem pare!' },
    { emoji: '🌺', texto: 'Tem uma energia que contagia todo mundo positivamente.' },
    { emoji: '💎', texto: 'Uma pessoa rara — dessas que aparecem uma vez na vida.' },
    { emoji: '🦁', texto: 'Tem coragem pra encarar qualquer desafio de frente.' },
    { emoji: '🎵', texto: 'Deixa tudo ao redor mais bonito só com sua presença.' },
    { emoji: '🌙', texto: 'Brilha mesmo nas situações mais difíceis.' },
    { emoji: '🤝', texto: 'É o tipo de pessoa que nunca abandona quem precisa.' },
    { emoji: '⭐', texto: 'Uma estrela que ninguém consegue apagar.' },
    { emoji: '🍀', texto: 'Quem te tem por perto tem muita sorte!' },
  ];

  const { emoji, texto } = elogios[Math.floor(Math.random() * elogios.length)];

  await sock.sendMessage(jid, {
    text:
      `💐 *ELOGIO PARA ${display.toUpperCase()}* 💐\n\n` +
      `${emoji} _${texto}_\n\n` +
      `_Elogio 100% verdadeiro e merecido! ✨_`,
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !crush ──────────────────────────────────────────────────────────────────
async function handleCrush(sock, msg, content, jid, author, contactNames) {
  if (await avisarSeSomenteGrupo(sock, msg, jid, '/crush', 'É necessário marcar outra pessoa para calcular a compatibilidade do crush.')) return;

  const contextInfo  = content?.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid?.[0] || null;

  if (!mentionedJid) {
    await sock.sendMessage(jid, {
      text: '💘 Marca seu crush!\nExemplo: *!crush @fulano*',
    }, { quoted: msg });
    return;
  }

  const senderJid = msg.key.participant || msg.key.remoteJid;
  if (await sameWhatsAppIdentity(mentionedJid, senderJid, sock, [], getAlternateSenderJids(msg))) {
    await sock.sendMessage(jid, {
      text: '😂 Narcisista! Você não pode ser seu próprio crush! 💀',
    }, { quoted: msg });
    return;
  }

  const nomeAlvo = await resolveDisplayName(mentionedJid, sock, contactNames);
  const chance   = Math.floor(Math.random() * 101);

  const faixas = [
    {
      max: 10, emoji: '💀',
      frases: [
        'Nem em sonho vai rolar... Desiste logo!',
        'O universo gargalhou quando você pensou nisso. 😭',
        `${nomeAlvo} nem sabe que você existe nesse nível. 💀`,
        'Zero chance. Nem com muito esforço. Parte pra próxima.',
      ],
    },
    {
      max: 25, emoji: '💔',
      frases: [
        'Não vai rolar. Parte pra próxima! 😬',
        `${nomeAlvo} te vê como... nada. Infelizmente. 😅`,
        'A chance é tão pequena que nem aparece no gráfico.',
        'Amor não correspondido clássico. Chora e segue em frente.',
      ],
    },
    {
      max: 45, emoji: '🤷',
      frases: [
        'Talvez! Ninguém sabe. Tenta a sorte! 😅',
        'Cinquenta por cento de esperança, cinquenta de decepção.',
        `${nomeAlvo} pode até ter notado você. Ou não. Vai saber.`,
        'Incerto. O destino tá de mau humor hoje.',
      ],
    },
    {
      max: 65, emoji: '💕',
      frases: [
        `Tem uma boa chance! Vai lá falar com ${nomeAlvo}! 👀`,
        'A energia tá favorável! Só falta você tomar coragem.',
        `${nomeAlvo} provavelmente já te notou. Aproveita! 😏`,
        'Dá pra rolar sim! Para de procrastinar e age logo!',
      ],
    },
    {
      max: 85, emoji: '🔥',
      frases: [
        'Tá pegando fogo! Só falta dar o primeiro passo!',
        `${nomeAlvo} tá esperando sem saber que tá esperando. Corre!`,
        'A faísca já existe. Só falta você soprar. 🔥',
        'Quente demais! O grupo todo já viu que tem clima!',
      ],
    },
    {
      max: 99, emoji: '💍',
      frases: [
        'Casamento confirmado pelo universo! 😍✨',
        `${nomeAlvo} e você foram feitos um pro outro. Fica claro.`,
        'Nível noivado. Só falta o anel e a festa. 💍',
        'O destino já decidiu. Você só precisa aparecer.',
      ],
    },
    {
      max: 101, emoji: '👑',
      frases: [
        'ALMA GÊMEA! Escritos nas estrelas! 🌟',
        `${nomeAlvo} é sua pessoa. Sem discussão. O cosmos confirmou.`,
        '100%! Isso é raro demais. Não desperdiça essa chance! 👑',
        'Amor épico nível filme. O grupo inteiro vai vibrar com isso. 🎊',
      ],
    },
  ];

  const faixa  = faixas.find(f => chance < f.max);
  const resposta = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra  = buildBar(chance, '💘');

  await sock.sendMessage(jid, {
    text:
      `💘 *CRUSH REPORT* 💘\n\n` +
      `*${author}* tem crush em *${nomeAlvo}*\n\n` +
      `${barra} *${chance}%* ${faixa.emoji}\n\n` +
      `💬 _${resposta}_`,
    mentions: [mentionedJid],
  }, { quoted: msg });
}

// ─── !cantada ─────────────────────────────────────────────────────────────────
async function handleCantada(sock, msg, content, jid, author, contactNames) {
  const contextInfo  = content?.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid?.[0] || null;
  const nomeAlvo = mentionedJid
    ? await resolveDisplayName(mentionedJid, sock, contactNames)
    : null;

  const cantadas = [
    'Você é tão bonito(a) que até o WiFi fica mais rápido perto de você. 📶',
    'Sabe que você me lembra minha conta bancária? Sempre no meu pensamento. 💭',
    'Posso te seguir no Instagram? Minha mãe sempre me disse pra seguir meus sonhos. 😏',
    'Você tem GPS? Porque me perdi nos seus olhos. 👀',
    'Você é chef? Porque tá destruindo meu coração igual a um prato gourmet. 👨‍🍳',
    'Se beleza fosse crime, você estaria preso(a) há anos. 🔒',
    'Você é Google? Porque tem tudo que eu tava procurando. 🔍',
    'Seu pai é ladrão? Porque você roubou meu coração. 💔',
    'Você é anestesista? Porque me deixou completamente apaixonado(a). 💉',
    'Sabe programar? Porque você travou meu coração com um bug de amor. 💻',
    'Você é um alarme? Porque você é a primeira coisa que quero ver de manhã. ⏰',
    'É de outro planeta? Porque uma pessoa assim não existe na Terra. 🪐',
    'Você é espelho? Porque me vejo com você. 🪞',
    'Sabe fazer macarrão? Porque você é macarrão. 🍝',
    'Você é elevador? Porque me eleva só de te ver. 🛗',
    'É músico(a)? Porque você tem o ritmo do meu coração. 🎵',
    'Você gosta de redes sociais? Porque você tem todos os meus likes. ❤️',
    'É médico(a)? Porque meu coração acelera quando você aparece. 💓',
    'Você é wi-fi? Porque sinto sua conexão de longe. 📡',
    'É padeiro(a)? Porque você é um pão. 🍞',
    ...CANTADAS_EXTRAS,
  ];

  const cantada = cantadas[Math.floor(Math.random() * cantadas.length)];
  const destino = nomeAlvo ? ` para *${nomeAlvo}*` : '';

  const reacoes = [
    '😏 Funcionou ou deu cringe?',
    '🤡 Pode apostar que não vai funcionar.',
    '😂 Quem escreveu isso merece um prêmio.',
    '👀 Aguardando a resposta...',
    '🫣 Coragem! Pelo menos tentou!',
  ];

  const reacao = reacoes[Math.floor(Math.random() * reacoes.length)];

  await sock.sendMessage(jid, {
    text:
      `💋 *CANTADA${destino ? ` DE ${author.toUpperCase()}` : ''}*${destino}\n\n` +
      `_"${cantada}"_\n\n` +
      `${reacao}`,
    mentions: mentionedJid ? [mentionedJid] : [],
  }, { quoted: msg });
}

// ─── !safadeza ───────────────────────────────────────────────────────────────
async function handleSafadeza(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct     = Math.floor(Math.random() * 101);
  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 10, emoji: '😇',
      frases: [
        'Santinho(a)! Nem sabe o que é safadeza!',
        'Puro(a) como água de nascente. Impressionante.',
        'Inocente demais. O grupo te protege. 🕊️',
        'Zero safadeza. Nem por acidente.',
      ],
    },
    {
      max: 25, emoji: '🥺',
      frases: [
        'Inocentinho(a) demais! Precisa se soltar!',
        'Tem um potencial aí escondido, mas ainda não acordou.',
        'Certinho(a) na teoria. Na prática... talvez. 👀',
        'Ainda na fase de corar com piada de duplo sentido.',
      ],
    },
    {
      max: 40, emoji: '😊',
      frases: [
        'Certinho(a) por fora, mas tem um olhar suspeito! 👀',
        'Na rua é educado(a), mas no zap já mandou umas coisas... 😏',
        'Parece inocente mas o histórico de conversa diz outra coisa.',
        'Safadinho(a) envergonhado(a). O pior tipo. 😂',
      ],
    },
    {
      max: 55, emoji: '😏',
      frases: [
        'Na média! Safado(a) na medida certa!',
        'Nem santo(a) nem demônio. Um equilíbrio suspeito.',
        'Safadeza controlada. Sabe a hora certa de liberar.',
        'O grupo já desconfia mas não tem prova ainda.',
      ],
    },
    {
      max: 70, emoji: '🔥',
      frases: [
        'Bastante safado(a)! Todo mundo já desconfia!',
        'Safadeza em nível avançado. O grupo já sabe de tudo.',
        'Tá no top 3 mais safados(as) do grupo facilmente.',
        'Ninguém se surpreende mais com as histórias dessa pessoa. 😂',
      ],
    },
    {
      max: 84, emoji: '😈',
      frases: [
        'Muito safado(a)! Uma lenda viva do grupo!',
        'Nível lendário. As histórias já viraram folclore.',
        'Devia ter um aviso de conteúdo adulto antes de falar.',
        'O grupo usa como referência de safadeza. Orgulho duvidoso. 🏅',
      ],
    },
    {
      max: 92, emoji: '👹',
      frases: [
        'Nível absurdo! Deveria ter vergonha... mas não tem!',
        'Safadeza que assusta até os mais experientes do grupo.',
        'Ultrapassou limites que nem sabíamos que existiam.',
        'A psicologia ainda não tem nome pra esse nível. 💀',
      ],
    },
    {
      max: 99, emoji: '☠️',
      frases: [
        'PERIGO EXTREMO! Fuja enquanto é tempo!',
        'Safadeza biónica. Um fenômeno da natureza.',
        'Nem o diabo acredita no que essa pessoa já fez.',
        'O grupo considera colocar uma placa de aviso antes de responder. ☠️',
      ],
    },
    {
      max: 101, emoji: '🏆',
      frases: [
        '100% SAFADO(A)! Campeão(ã) absoluto(a) do grupo! 🎊',
        'Hall da fama da safadeza. Intocável. Lendário(a).',
        'Número um. Inigualável. O grupo nunca viu igual.',
        'RECORDE MUNDIAL! Precisam criar uma categoria nova só pra essa pessoa. 👑',
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct, '🟥');

  await sock.sendMessage(jid, {
    text: montarCartaoMedidorBrincadeira({ emoji: faixa.emoji, titulo: 'SAFADÔMETRO', display, indicador: barra + ' *' + pct + '%*', frase }),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !tiro
async function handleTiro(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = mentionedJid ? nome : author;
  const acertou = Math.random() < 0.5;
  const alternativas = acertou
    ? [
      `*${author}* acertou *${display}* com uma pontaria impressionante! 🎯`,
      ...TIROS_EXTRA.acertos.map(frase =>
        frase.replaceAll('{atirador}', author).replaceAll('{alvo}', display)
      ),
    ]
    : [
      `*${author}* atirou em *${display}* e errou completamente! 😂`,
      ...TIROS_EXTRA.erros.map(frase =>
        frase.replaceAll('{atirador}', author).replaceAll('{alvo}', display)
      ),
    ];
  const resultado = alternativas[Math.floor(Math.random() * alternativas.length)];

  await sock.sendMessage(jid, {
    text: montarCartaoJogo(
      acertou ? '🎯 *TIRO CERTEIRO!*' : '💨 *TIRO ERRADO!*',
      [
        `👤 *Atirador:* ${author}`,
        `🎯 *Alvo:* ${display}`,
        '',
        resultado,
        '',
        '_Resultado fictício de uma brincadeira de pontaria. Só zoeira!_',
      ]
    ),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// 220 causas no total: 20 clássicas + 200 novas.
const CAUSAS_MORTE = Object.freeze([
  'escorregou numa casca de banana e foi de base 🍌',
  'morreu de vergonha alheia assistindo o próprio histórico do YouTube 📱',
  'foi vencido(a) num duelo de olhar com um pombo e perdeu 🐦',
  'engasgou tentando explicar que não é burro(a) 🧠',
  'foi derrubado(a) por um Roomba com raiva 🤖',
  'overdose de meme ruim no grupo da família 💀',
  'morreu esperando o Pix cair 🏦',
  'pisou no Lego às 3 da manhã e o coração não aguentou 🧱',
  'morreu de preguiça mesmo, literalmente 🦥',
  'assistiu série até o sol nascer e o corpo desistiu 📺',
  'morreu tentando entender a conta de luz 📄',
  'foi atropelado(a) por carrinho de mercado descontrolado 🛒',
  'morreu de tédio numa reunião que poderia ser e-mail 💼',
  'tomou um susto com notificação de ex e parou o coração 📲',
  'foi fulminado(a) por raio enquanto procurava sinal de internet 📶',
  'morreu lendo briga política no Twitter 🐦',
  'sufocou tentando abrir embalagem lacrada 📦',
  'morreu de fome esperando a pizza chegar 🍕',
  'foi eliminado(a) pelo próprio antivírus 🦠',
  'morreu de susto quando o carregador chegou em 1% 🔋',
  ...MORTES_ADICIONAIS,
]);

// ─── !morte
async function handleMorte(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = String(mentionedJid ? nome : author || 'Alguém');
  const idade = Math.floor(Math.random() * 81) + 20;
  const causa = CAUSAS_MORTE[Math.floor(Math.random() * CAUSAS_MORTE.length)];
  const idMencionado = mentionedJid
    ? String(alvoJid).split('@')[0].split(':')[0]
    : null;
  const vitima = idMencionado
    ? '@' + idMencionado + ' (' + display + ')'
    : '*' + display + '*';

  await sock.sendMessage(jid, {
    text: formatarCartaoTicoOrnamentado('🔮 DESTINO REVELADO', [
      '💀 *PREVISÃO DE MORTE*',
      '',
      '👤 *Vítima:* ' + vitima,
      '🎂 *Idade prevista:* ' + idade + ' anos',
      '',
      '⚰️ *CAUSA MORTIS*',
      '_' + causa + '_',
      '',
      '📜 *LAUDO OFICIAL DO TICO*',
      '_Uma previsão completamente aleatória, feita só para a brincadeira. Não leve a sério!_',
    ]),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !roletarussa
async function handleRoletaRussa(sock, msg, content, jid, author) {
  const morreu = Math.random() < 1 / 6;

  const frasesMorte = [
    `*${author}* colocou na cabeça, fechou o olho e... *BANG! 💥*\n\n☠️ _foi pro saco. Descanse em paz, otário(a)._`,
    `*${author}* girou o tambor cheio de confiança e... *BANG! 💥*\n\n💀 _confiou demais. Tchau!_`,
    `*${author}* rezou, soprou, girou e... *BANG! 💥*\n\n⚰️ _nem a reza ajudou. Vai com Deus._`,
  ];

  const frasesSobreviveu = [
    `*${author}* girou o tambor tremendo e... *CLIQUE! 😅*\n\n✅ _sem bala! Dessa vez escapou, sortudo(a)._`,
    `*${author}* fechou o olho, esperou o fim e... *CLIQUE! 😅*\n\n😂 _tá vivo(a), acredita? Aproveita enquanto dura._`,
    `*${author}* quase mijou de medo e... *CLIQUE! 😅*\n\n🎉 _sobreviveu! Mas o susto ficou._`,
  ];

  const frase = morreu
    ? frasesMorte[Math.floor(Math.random() * frasesMorte.length)]
    : frasesSobreviveu[Math.floor(Math.random() * frasesSobreviveu.length)];

  await sock.sendMessage(jid, {
    text: `🔫 *ROLETA RUSSA* 🔫\n\n${frase}`,
  }, { quoted: msg });
}

// ─── !roletarussa2 (com menção)
async function handleRoletaRussa2(sock, msg, content, jid, author, contactNames) {
  if (await avisarSeSomenteGrupo(sock, msg, jid, '/roletarussa2', 'Esta versão coloca você e outra pessoa marcada na mesma rodada.')) return;

  const contextInfo  = content?.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid?.[0] || null;

  if (!mentionedJid) {
    await sock.sendMessage(jid, {
      text: '⚠️ Marca alguém pra jogar!\nExemplo: *!roletarussa2 @fulano*',
    }, { quoted: msg });
    return;
  }

  const nomeAlvo = await resolveDisplayName(mentionedJid, sock, contactNames, { fallback: 'Participante' });
  const morreu = Math.random() < 1 / 6;
  const frasesMorte = [
    `*${author}* apontou pra *${nomeAlvo}* sem dó e... *BANG! 💥*\n\n☠️ _foi pro outro lado. Brutal._`,
    `*${author}* olhou nos olhos de *${nomeAlvo}*, sorriu e... *BANG! 💥*\n\n💀 _não vai lembrar de nada._`,
    `*${author}* disse "confia em mim" pra *${nomeAlvo}* e... *BANG! 💥*\n\n⚰️ _confiou. Erro fatal._`,
  ];
  const frasesSobreviveu = [
    `*${author}* apontou pra *${nomeAlvo}* e... *CLIQUE! 😅*\n\n✅ _sobreviveu! Dessa vez._`,
    `*${author}* tentou se livrar de *${nomeAlvo}* e... *CLIQUE! 😅*\n\n😂 _não foi dessa vez. Ainda tá aqui pra encher o saco._`,
    `*${author}* apontou cheio de confiança e... *CLIQUE! 😅*\n\n🎉 *${nomeAlvo}* _escapou! O universo protegeu._`,
  ];
  const frase = morreu
    ? frasesMorte[Math.floor(Math.random() * frasesMorte.length)]
    : frasesSobreviveu[Math.floor(Math.random() * frasesSobreviveu.length)];

  await sock.sendMessage(jid, {
    text: `🔫 *ROLETA RUSSA* 🔫\n\n${frase}`,
  }, { quoted: msg });
}

// ─── !roletarussa3 (grupo inteiro)
async function handleRoletaRussa3(sock, msg, jid, author, senderJid) {
  if (await avisarSeSomenteGrupo(sock, msg, jid, '/roletarussa3', 'Esta versão sorteia um participante aleatório entre os membros do grupo.')) return;

  try {
    const meta    = await sock.groupMetadata(jid);
    const membros = meta.participants
      .map(p => p.id)
      .filter(id => id !== senderJid);

    if (!membros.length) {
      await sock.sendMessage(jid, {
        text: '⚠️ Não tem ninguém aqui pra morrer além de você!',
      }, { quoted: msg });
      return;
    }

    const vitimaJid = membros[Math.floor(Math.random() * membros.length)];
    const participante = meta.participants.find(p => p.id === vitimaJid);
    const nomeVitima = await resolveDisplayName(vitimaJid, sock, {}, {
      candidateJids: getParticipantJids(participante),
      preferredName: participante?.notify || participante?.name,
      fallback: 'Participante',
    });

    const frases = [
      `O tambor girou entre todo mundo...\n\n💥 *BANG!* A bala pegou *${nomeVitima}*!\n\n☠️ _Vai com Deus, otário(a)._`,
      `Todo mundo rezando e o destino escolheu...\n\n💥 *BANG!* Direto em *${nomeVitima}*!\n\n💀 _O grupo agradece pelo sacrifício._`,
      `Silêncio total, tambor girando e...\n\n💥 *BANG!* *${nomeVitima}* levou!\n\n⚰️ _Nem viu vir. Descanse em paz._`,
    ];

    const frase = frases[Math.floor(Math.random() * frases.length)];

    await sock.sendMessage(jid, {
      text: `🔫 *ROLETA RUSSA NO GRUPO* 🔫\n\n${frase}`,
    }, { quoted: msg });

  } catch (error) {
    logError('handleRoletaRussa3', error, 'Falha ao buscar membros ou sortear participante');
    await sock.sendMessage(jid, {
      text: '❌ Não consegui realizar o sorteio agora. Tente novamente em instantes.',
    }, { quoted: msg });
  }
}

// ─── !falta
async function handleFalta(sock, msg, content, jid) {
  const faltas = [
    'Falta de educação!',
    'Falta de noção!',
    'Falta de vergonha na cara!',
    'Falta de amor próprio!',
    'Falta de QI!',
    'Falta de compromisso!',
    'Falta de caráter!',
    'Falta de bom senso!',
    ...FALTAS_EXTRA,
  ];

  const falta = faltas[Math.floor(Math.random() * faltas.length)];

  await sock.sendMessage(jid, {
    text: formatarCartaoTicoOrnamentado('🟨 CARTÃO AMARELO', [
      '⚽ *Infração identificada:*',
      `_${falta}_`,
      '',
      '🧑‍⚖️ *Decisão do árbitro:* advertência aplicada!',
      '_A próxima infração pode render outro cartão._',
    ]),
  }, { quoted: msg });
}

// ─── !baterfalta
async function handleBaterFalta(sock, msg, content, jid, author, contactNames) {
  if (await avisarSeSomenteGrupo(sock, msg, jid, '/baterfalta', 'A cobrança precisa de outra pessoa marcada para representar quem está na barreira.')) return;

  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid?.[0] || null;

  if (!mentionedJid) {
    await sock.sendMessage(jid, {
      text: formatarCartaoTicoOrnamentado('⚠️ MARQUE QUEM ESTÁ NA BARREIRA', ['Para cobrar a falta, marque a pessoa que vai representar a barreira.', '', 'Exemplo: *!baterfalta @fulano*']),
    }, { quoted: msg });
    return;
  }

  const nomeAlvo = await resolveDisplayName(mentionedJid, sock, contactNames);

  const resultados = [
    // ⚽ Gol
    {
      tipo: 'gol',
      titulo: '⚽ *GOL!*',
      chance: 0.33,
      frases: [
        `⚽ *GOL!* *${author}* bateu colocado no ângulo e o goleiro nem viu! 🥅🔥\n\n_${nomeAlvo} ficou plantado olhando a bola entrar._`,
        `⚽ *GOLAÇO!* *${author}* cobrou no cantinho e não teve defesa! 🏆\n\n_${nomeAlvo} jogou o boné no chão de raiva._`,
        `⚽ *GOL DE PLACA!* *${author}* mandou uma bomba no ângulo! 🔥\n\n_${nomeAlvo} nem se mexeu. Humilhação total._`,
        `⚽ *GOL!* *${author}* enganou a barreira e mandou rasteiro! 🥅\n\n_${nomeAlvo} mergulhou pro lado errado. Clássico._`,
        ...BATER_FALTA_EXTRA.gol.map(frase => frase.replaceAll('{cobrador}', author).replaceAll('{alvo}', nomeAlvo)),
      ],
    },
    // 😬 Trave
    {
      tipo: 'trave',
      titulo: '😬 *NA TRAVE!*',
      chance: 0.66,
      frases: [
        `😬 *NA TRAVE!* *${author}* bateu e a bola beijou o poste! Que azar! 😩\n\n_${nomeAlvo} suspirou de alívio e agradeceu aos céus._`,
        `😬 *TRAVESSÃO!* *${author}* levantou a bola e acertou em cheio na madeira! 😤\n\n_${nomeAlvo} saiu correndo antes do rebote._`,
        `😬 *NA TRAVE E SAIU!* Que crueldade com *${author}*! 😭\n\n_${nomeAlvo} riu na cara dura._`,
        `😬 *QUASE!* *${author}* bateu colocado mas a trave salvou *${nomeAlvo}*! 😱\n\n_Milímetros de diferença. A vida é cruel._`,
        ...BATER_FALTA_EXTRA.trave.map(frase => frase.replaceAll('{cobrador}', author).replaceAll('{alvo}', nomeAlvo)),
      ],
    },
    // 🙈 Fora
    {
      tipo: 'fora',
      titulo: '🙈 *PRA FORA!*',
      chance: 1.01,
      frases: [
        `🙈 *PRA FORA!* *${author}* bateu e a bola foi parar no estacionamento! 😂\n\n_${nomeAlvo} saiu rindo e nem olhou pra trás._`,
        `🙈 *NAS ARQUIBANCADAS!* *${author}* chutou com tanta força que a bola sumiu! 🚀\n\n_${nomeAlvo} perguntou se precisava de ajuda._`,
        `🙈 *QUE HORROR!* *${author}* escorregou na hora de bater e mandou no corner! 😭\n\n_${nomeAlvo} bateu palma com pena._`,
        `🙈 *MANDOU PRO UNIVERSO!* *${author}* arrancou o chute e errou o alvo por 3 metros! 🌌\n\n_${nomeAlvo} tirou foto pra mandar no grupo._`,
        ...BATER_FALTA_EXTRA.fora.map(frase => frase.replaceAll('{cobrador}', author).replaceAll('{alvo}', nomeAlvo)),
      ],
    },
  ];

  const sorteio = Math.random();
  const resultado = resultados.find(r => sorteio < r.chance);
  const texto = resultado.frases[Math.floor(Math.random() * resultado.frases.length)];

  await sock.sendMessage(jid, {
    text: formatarCartaoTicoOrnamentado('⚽ COBRANÇA DE FALTA', [
      `👤 *Cobrador:* ${author}`,
      `🧤 *Na barreira:* ${nomeAlvo}`,
      '',
      resultado.titulo,
      texto,
      '',
      '_Narração fictícia para a brincadeira. O placar oficial continua intacto._',
    ]),
    mentions: [mentionedJid],
  }, { quoted: msg });
}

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

// ─── !maldizer
async function handleMaldizer(sock, msg, jid, author, content, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = mentionedJid ? nome : author;

  const maldicoes = [
    `*${display}* vai pisar em LEGO descalço(a) todo dia pelo resto da vida! 😱`,
    `*${display}* está condenado(a) a ter Wi-Fi lento exatamente na hora de mandar mensagem importante! 📵`,
    `Os carregadores de *${display}* vão quebrar sempre na hora mais crítica! 🔌`,
    `Uma música irritante vai ficar presa na cabeça de *${display}* por toda a eternidade! 🎵`,
    `*${display}* vai errar a cama toda vez que se jogar nela de noite! 🛏️`,
    `A bateria de *${display}* vai sempre chegar a 1% longe de qualquer tomada! 🔋`,
    `Todo sorvete de *${display}* vai cair antes da primeira lambida! 🍦`,
    `*${display}* vai chegar um minuto atrasado(a) pra tudo pelo resto da vida! ⏰`,
    `Os fones de *${display}* vão enrolar do nada pra sempre! 🎧`,
    `*${display}* vai morder a língua pelo menos uma vez por dia! 😬`,
    `*${display}* sempre vai mandar mensagem pra pessoa errada no pior momento! 📱`,
    `O dedo mindinho de *${display}* vai encontrar cada quina de móvel existente! 🦶`,
    `*${display}* vai abrir embalagem de salgadinho e ela vai rasgar pelo lado errado pra sempre! 🍿`,
    `*${display}* sempre vai esquecer o que ia falar exatamente quando abrir a boca! 🗣️`,
    `Toda vez que *${display}* deitar pra dormir, vai lembrar de uma vergonha de 10 anos atrás! 😳`,
    `*${display}* vai sempre colocar a roupa ao contrário na pressa! 👕`,
    `O último biscoito do pacote de *${display}* vai sempre quebrar dentro da embalagem! 🍪`,
    ...MALDICOES_EXTRA.map(frase => frase.replaceAll('{nome}', '*' + display + '*')),
  ];

  const maldicao = maldicoes[Math.floor(Math.random() * maldicoes.length)];

  const encerramentos = [
    '_Que o universo tenha piedade! 💀_',
    '_Está lançada. Sem volta. ☠️_',
    '_O destino anotou. Boa sorte. 🔮_',
    '_Rezem por *' + display + '*. Vai precisar. 😈_',
    '_Nem simpatia resolve isso. 💀_',
  ];

  const encerramento = encerramentos[Math.floor(Math.random() * encerramentos.length)];

  await sock.sendMessage(jid, {
    text: `🔮 *MALDIÇÃO DE ${display.toUpperCase()}* 🔮\n\n☠️ _${maldicao}_\n\n${encerramento}`,
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !fortuna
async function handleFortuna(sock, msg, jid, author, content, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const display = mentionedJid ? nome : author;

  const fortunas = [
    { emoji: '💎', texto: `*${display}* encontrará riqueza em um lugar completamente inesperado. Fique atento(a).` },
    { emoji: '😊', texto: `Uma alegria enorme está chegando pra *${display}* sem avisar. Prepare o coração.` },
    { emoji: '✨', texto: `O destino conspira completamente a favor de *${display}* agora. Não desperdice.` },
    { emoji: '🌟', texto: `Algo muito bom está prestes a acontecer com *${display}*. O universo já decidiu.` },
    { emoji: '🍀', texto: `A sorte está do lado de *${display}* hoje. Tudo que tentar vai fluir. Aproveite.` },
    { emoji: '❤️', texto: `Alguém especial vai aparecer na vida de *${display}* em breve. Os sinais já estão aí.` },
    { emoji: '📈', texto: `Uma oportunidade única está chegando pra *${display}*. Quem hesitar vai perder.` },
    { emoji: '🎁', texto: `Uma surpresa agradável está a caminho de *${display}*. Pode ser hoje mesmo.` },
    { emoji: '🌙', texto: `A noite reserva algo especial pra *${display}*. Não duerma cedo.` },
    { emoji: '🤝', texto: `Uma velha amizade vai se renovar na vida de *${display}*. Talvez mais do que amizade.` },
    { emoji: '🚀', texto: `*${display}* está prestes a dar um salto que vai surpreender todo mundo, inclusive você.` },
    { emoji: '🌊', texto: `Uma onda de mudança está chegando pra *${display}*. Surfe ou afunda. A escolha é sua.` },
    { emoji: '🎯', texto: `*${display}* vai acertar em cheio em algo que tentou antes e não deu certo. Tente de novo.` },
    { emoji: '🦋', texto: `Uma transformação silenciosa está acontecendo com *${display}*. Em breve todos vão notar.` },
    { emoji: '🔑', texto: `*${display}* vai encontrar a resposta que procura onde menos espera. Preste atenção.` },
  ];

  fortunas.push(...FORTUNAS_EXTRA.map(item => ({
    emoji: item.emoji,
    texto: item.texto.replaceAll('{nome}', display),
  })));

  const { emoji, texto } = fortunas[Math.floor(Math.random() * fortunas.length)];

  const encerramentos = [
    '_O universo falou. Acredite._',
    '_O biscoito nunca mente. Confie._',
    '_Está escrito. É pra acontecer._',
    '_Guarda essa mensagem. Você vai lembrar dela._',
  ];

  const encerramento = encerramentos[Math.floor(Math.random() * encerramentos.length)];

  await sock.sendMessage(jid, {
    text: montarCartaoJogo('🥠 *BISCOITO DA FORTUNA*', [
      `👤 *Destinatário:* ${display}`,
      '',
      `${emoji} _${texto}_`,
      '',
      encerramento,
      '_Mensagem aleatória para entretenimento; não é uma previsão real._',
    ]),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !compatibilidade
async function handleCompatibilidade(sock, msg, content, jid, author, contactNames) {
  if (await avisarSeSomenteGrupo(sock, msg, jid, '/compatibilidade', 'A análise compara você com outra pessoa marcada na conversa.')) return;

  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid?.[0] || null;

  if (!mentionedJid) {
    await sock.sendMessage(jid, {
      text: '⚠️ Marca alguém!\nExemplo: *!compatibilidade @fulano*',
    }, { quoted: msg });
    return;
  }

  const nomeAlvo = await resolveDisplayName(mentionedJid, sock, contactNames);
  const pct = Math.floor(Math.random() * 101);
  const barra = buildBar(pct, '❤️');

  const faixas = [
    {
      max: 11,
      emoji: '💔',
      frases: [
        `Incompatíveis demais! *${author}* e *${nomeAlvo}* nem como vizinhos funcionariam. 😬`,
        `O universo disse não. *${author}* e *${nomeAlvo}* são forças opostas que não se atraem. 💔`,
        `*${author}* e *${nomeAlvo}* juntos? Os astros riram e voltaram a dormir. 😂`,
        `Menos de 10%! *${author}* e *${nomeAlvo}* dariam errado em qualquer dimensão paralela. 💀`,
      ],
    },
    {
      max: 31,
      emoji: '😅',
      frases: [
        `*${author}* e *${nomeAlvo}* são bem diferentes... mas impossível nunca é, né? Com muito esforço. 😅`,
        `Baixa compatibilidade. *${author}* e *${nomeAlvo}* precisariam de milagre e terapia. 🙏`,
        `*${author}* e *${nomeAlvo}* têm potencial zero, mas o coração é teimoso. Boa sorte. 😬`,
        `Difícil, mas não impossível. *${author}* e *${nomeAlvo}* só precisam de paciência infinita. ☕`,
      ],
    },
    {
      max: 51,
      emoji: '🤝',
      frases: [
        `*${author}* e *${nomeAlvo}* dão uma boa amizade! Romance é arriscado demais pra esse nível. 😅`,
        `50/50! *${author}* e *${nomeAlvo}* se dão bem, mas um relacionamento seria uma aposta. 🎲`,
        `*${author}* e *${nomeAlvo}* têm química de colega de trabalho. Funciona no horário comercial. 🤝`,
        `Na metade! *${author}* e *${nomeAlvo}* provavelmente já tiveram uma discussão estranha. Convivem bem assim mesmo. 😂`,
      ],
    },
    {
      max: 71,
      emoji: '💕',
      frases: [
        `Boa compatibilidade! *${author}* e *${nomeAlvo}* se combinam mais do que admitem. 😊`,
        `*${author}* e *${nomeAlvo}* têm futuro! Alguém precisa dar o primeiro passo. 💕`,
        `Acima da média! *${author}* e *${nomeAlvo}* provavelmente já pensaram nisso antes. 👀`,
        `*${author}* e *${nomeAlvo}* se completam de um jeito que o grupo já percebeu faz tempo. 😏`,
      ],
    },
    {
      max: 90,
      emoji: '💖',
      frases: [
        `Excelente match! *${author}* e *${nomeAlvo}* têm tudo pra dar muito certo! 🔥`,
        `*${author}* e *${nomeAlvo}* são compatíveis demais. Alguém tá fingindo não perceber. 💖`,
        `Alto nível! *${author}* e *${nomeAlvo}* foram feitos um pro outro e tão enrolando. 😤`,
        `*${author}* e *${nomeAlvo}* combinam tanto que dá inveja. O grupo aprova. 👏`,
      ],
    },
    {
      max: 100,
      emoji: '💗',
      frases: [
        `Quase almas gêmeas! *${author}* e *${nomeAlvo}* não pode deixar escapar isso! 😍`,
        `99%! *${author}* e *${nomeAlvo}* foram separados no nascimento e o destino quer reunir. 💗`,
        `*${author}* e *${nomeAlvo}* têm compatibilidade absurda! O 1% restante é só frescura. 😂`,
        `Praticamente perfeitos! *${author}* e *${nomeAlvo}* tão perdendo tempo separados. 💀`,
      ],
    },
    {
      max: 101,
      emoji: '💑',
      frases: [
        `100%! Almas gêmeas confirmadas! *${author}* e *${nomeAlvo}* casem logo! ✨`,
        `MÁXIMO ABSOLUTO! *${author}* e *${nomeAlvo}* foram escritos nas estrelas. Literalmente. 🌟`,
        `*${author}* e *${nomeAlvo}* são 100% compatíveis. O grupo vai ao casamento? 💒`,
        `Perfeitos um pro outro! *${author}* e *${nomeAlvo}* precisam parar de enrolar agora. 💑`,
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const comentario = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];

  await sock.sendMessage(jid, {
    text: `💕 *COMPATIBILIDADE* 💕\n\n*${author}* ${faixa.emoji} *${nomeAlvo}*\n\n${barra} *${pct}%*\n\n_${comentario}_`,
    mentions: [mentionedJid],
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
async function handleCorno(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct     = Math.floor(Math.random() * 101);
  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 11,
      emoji: '😇',
      frases: [
        `*${display}* fidelíssimo(a)! Nem em pensamento trai! 🕊️`,
        `Zero corno! *${display}* é leal até demais. Assustador. 😇`,
        `*${display}* nem sabe o que é isso. Inocência absoluta. 🕊️`,
        `*${display}* tão fiel que o parceiro(a) nem merece. 😇`,
      ],
    },
    {
      max: 31,
      emoji: '🤔',
      frases: [
        `*${display}* tem uns olhares suspeitos mas nada confirmado ainda... 👀`,
        `Baixo, mas não zero! *${display}* já flertou por cima sem contar pra ninguém. 🤔`,
        `*${display}* disse "somos só amigos" com muita convicção. Demais, até. 😏`,
        `O chifre de *${display}* ainda é invisível, mas tem quem jure que viu um brotinho. 🌱`,
      ],
    },
    {
      max: 51,
      emoji: '👀',
      frases: [
        `*${display}* na média! O chifre tá nascendo devagarzinho! 🌱`,
        `50/50! *${display}* tem umas situações inexplicáveis no histórico. 👀`,
        `*${display}* jura que foi só um momento fraco. Todo mundo diz isso. 😬`,
        `Na metade! *${display}* tá no caminho clássico do corno moderno. 😂`,
      ],
    },
    {
      max: 71,
      emoji: '🦌',
      frases: [
        `Chifre já aparecendo! O grupo sabe de tudo menos *${display}*! 😂`,
        `*${display}* já tem o chifre visível e ainda acha que ninguém notou. 🦌`,
        `O grupo todo já viu o chifre de *${display}*. Falta avisar o(a) próprio(a). 😅`,
        `*${display}* tá com chifre e carrega o celular do parceiro(a) sem questionar. 💀`,
      ],
    },
    {
      max: 90,
      emoji: '🐂',
      frases: [
        `CORNO(A) ASSUMIDO(A)! Os chifres de *${display}* já tão enormes! 🍵`,
        `*${display}* entrou no nível avançado! Já precisou abaixar a cabeça pra passar na porta. 😂`,
        `Alto nível! *${display}* tem chifre de fazer inveja em boi de fazenda. 🐂`,
        `*${display}* já virou referência no assunto dentro do grupo. Tragicamente. 💀`,
      ],
    },
    {
      max: 100,
      emoji: '☠️',
      frases: [
        `*${display}* precisa de capacete especial por causa do tamanho dos chifres! 💀`,
        `99%! *${display}* é lenda viva! O chifre já aparece no Google Maps. ☠️`,
        `*${display}* quase no topo! Os chifres já têm nome e sobrenome. 😂`,
        `*${display}* tá com 99% e ainda manda "boa noite amor" todo dia. Respeito torto. 💀`,
      ],
    },
    {
      max: 101,
      emoji: '🏆',
      frases: [
        `100% CORNO(A)! *${display}* é campeão(ã) absoluto(a) do chifre! Hall da fama! 🎊`,
        `RECORDE HISTÓRICO! *${display}* zerou o cornômetro! O grupo chora de respeito. 🏆`,
        `*${display}* chegou nos 100%! Os chifres já têm página própria na internet. 💀🎊`,
        `Máximo absoluto! *${display}* não carrega chifre, carrega um galho de árvore na cabeça. 🌳😂`,
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct, '🟫');

  await sock.sendMessage(jid, {
    text: montarCartaoMedidorBrincadeira({ emoji: '🦌', titulo: 'CORNÔMETRO', display, indicador: barra + ' *' + pct + '%*', frase }),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !gado
async function handleGado(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct     = Math.floor(Math.random() * 101);
  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 11,
      emoji: '😎',
      frases: [
        `*${display}* tem total controle! Não faz nada que não queira. Respeito. 😎`,
        `Zero gado! *${display}* é independente demais. A mulher que corra atrás. 💅`,
        `*${display}* nem lembra o nome da ex. Blindado(a) completamente. 🧊`,
        `Nenhum sinal de gadice em *${display}*. Esse(a) manda no próprio nariz. 😤`,
      ],
    },
    {
      max: 31,
      emoji: '🤨',
      frases: [
        `*${display}* já cancelou plano com os amigos "só uma vez" por causa dela. Só uma. 👀`,
        `Baixo, mas já tem umas atitudes suspeitas! *${display}* tá no caminho... 🤨`,
        `*${display}* disse "não sou gado" enquanto respondia mensagem em 3 segundos. 📱`,
        `Ainda controlado(a), mas *${display}* já deixou de sair pra ficar de chamada. Sinal amarelo. 🟡`,
      ],
    },
    {
      max: 51,
      emoji: '🐄',
      frases: [
        `*${display}* na média! Já muda de humor dependendo do status dela no WhatsApp. 📱`,
        `50/50! *${display}* nega que é gado mas o histórico conta outra história. 😂`,
        `*${display}* já ficou acordado(a) até as 3h esperando resposta. Clássico. 🌙`,
        `Na metade! *${display}* ainda resiste, mas a gadice tá aflorando devagarzinho. 🐄`,
      ],
    },
    {
      max: 71,
      emoji: '🐮',
      frases: [
        `Gado em evolução! *${display}* já pagou conta de restaurante sem nem ser convidado(a). 💸`,
        `*${display}* já mandou "bom dia amor" sem receber resposta por 3 dias seguidos. 🌅`,
        `O grupo todo sabe que *${display}* é gado. Só *${display}* acha que tá se segurando. 😅`,
        `*${display}* já disse "ela é diferente" pra justificar tudo. Todo gado diz isso. 🐮`,
      ],
    },
    {
      max: 90,
      emoji: '🐂',
      frases: [
        `GADO RAÇUDO! *${display}* já fez coisa que nem a própria mãe acreditaria. 💀`,
        `*${display}* cancelou viagem com os amigos porque ela ficou de mau humor. Trágico. 🐂`,
        `Alto nível! *${display}* já pediu desculpa sem saber nem o que fez de errado. 😂`,
        `*${display}* já passou horas escrevendo mensagem, apagou tudo e mandou "oi". Gadão(ona). 💀`,
      ],
    },
    {
      max: 100,
      emoji: '☠️',
      frases: [
        `*${display}* quase no topo! Já transferiu dinheiro pra ela com coração na descrição. 💸☠️`,
        `99%! *${display}* é referência de gadice no grupo. Lenda trágica. 😂`,
        `*${display}* já abriu mão de emprego, amigos e dignidade. Tudo por amor. ☠️`,
        `*${display}* tá com 99% e ainda manda "você é tudo pra mim" sem resposta. Icônico. 💀`,
      ],
    },
    {
      max: 101,
      emoji: '🏆',
      frases: [
        `100% GADO(A)! *${display}* é o(a) maior(a) de todos! Hall da fama da gadice! 🎊🐄`,
        `RECORDE HISTÓRICO! *${display}* zerou o gadômetro! O grupo chora de respeito. 🏆`,
        `*${display}* chegou nos 100%! Já tem estátua de gado no quintal em homenagem. 💀🎊`,
        `Máximo absoluto! *${display}* não é gado, é rebanho inteiro numa pessoa só. 🐄🐄🐄😂`,
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct, '🟤');

  await sock.sendMessage(jid, {
    text: montarCartaoMedidorBrincadeira({ emoji: '🐄', titulo: 'GADÔMETRO', display, indicador: barra + ' *' + pct + '%*', frase }),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !peitudo
async function handlePeitudo(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct     = Math.floor(Math.random() * 101);
  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 11,
      emoji: '🫓',
      frases: [
        `*${display}* plano(a) como prancha de surf! A tábua de passar roupa chora de inveja! 😂`,
        `*${display}* tão plano(a) que o nível de pedreiro usa como referência. 😭`,
        `Zero! *${display}* não tem nada ali, mas carrega com dignidade. Respeito. 🫓`,
        `*${display}* é aerodimânimco(a) pelo menos! Sem resistência nenhuma ali. 😂`,
      ],
    },
    {
      max: 31,
      emoji: '🍑',
      frases: [
        `*${display}* quase nada, mas tem um potencial enorme aí! 👀`,
        `Pouco, mas presente! *${display}* tá no início da jornada. 🍑`,
        `*${display}* tem o suficiente pra despertar a imaginação de alguém. 😏`,
        `Tem ali, sim! *${display}* não precisa reclamar, precisa de sutiã com certo. 👀`,
      ],
    },
    {
      max: 51,
      emoji: '🍈',
      frases: [
        `*${display}* na média! Nem muito nem pouco, tá equilibrado(a). 🍈`,
        `Mediano! *${display}* não impressiona, mas não decepciona. Respeitável. 😌`,
        `*${display}* na curva da normalidade! Sem reclamações do público. 😄`,
        `50/50! *${display}* tem exatamente o que precisa ter. Eficiente. 🍈`,
      ],
    },
    {
      max: 71,
      emoji: '🍉',
      frases: [
        `*${display}* considerável! O grupo já notou e fingiu que não! 😏`,
        `Acima da média! *${display}* tem mais que o básico e todo mundo sabe. 🍉`,
        `*${display}* tá bem servido(a)! Nem precisa forçar a barra pra aparecer. 😄`,
        `O peitômetro aprova *${display}*! Bem acima da concorrência. 👏`,
      ],
    },
    {
      max: 90,
      emoji: '🎯',
      frases: [
        `*${display}* muito abençoado(a)! A natureza foi generosa demais! 🙌`,
        `*${display}* tá no nível que causa distração visual involuntária. 😅`,
        `Alto nível! *${display}* precisa de engenharia estrutural séria. 🏗️`,
        `*${display}* tão abençoado(a) que até os inimigos param pra olhar. 😂`,
      ],
    },
    {
      max: 100,
      emoji: '🏋️',
      frases: [
        `ABSURDO! *${display}* precisa de suporte estrutural que a engenharia ainda não inventou! 💀`,
        `*${display}* tá em 99%! As costas pedem socorro toda manhã! 😭`,
        `*${display}* quase no máximo! Causa impacto ambiental de tão abençoado(a). 💀`,
        `99%! *${display}* precisou reforçar o rodapé da casa por segurança. 😂`,
      ],
    },
    {
      max: 101,
      emoji: '🏆',
      frases: [
        `100% PEITUDO(A)! *${display}* é lenda confirmada do grupo! 🎊`,
        `MÁXIMO HISTÓRICO! *${display}* zerou o peitômetro! A natureza se superou! 🏆`,
        `*${display}* chegou nos 100%! Patrimônio imaterial da humanidade. 🎊`,
        `100%! *${display}* deveria ter placa de "cuidado, curva perigosa". 😂🏆`,
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct, '🟪');

  await sock.sendMessage(jid, {
    text: montarCartaoMedidorBrincadeira({ emoji: faixa.emoji, titulo: 'PEITÔMETRO', display, indicador: barra + ' *' + pct + '%*', frase }),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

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
async function handleBundudo(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct     = Math.floor(Math.random() * 101);
  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 11,
      emoji: '🫓',
      frases: [
        `*${display}* plano(a) como tábua de passar roupa! A cadeira sente falta de contato. 😂`,
        `*${display}* não tem nada ali atrás! Desce escada sentado(a) e nem sente. 😭`,
        `Zero bunda! *${display}* de costas some de vista. Tragédia silenciosa. 💀`,
        `*${display}* tão plano(a) atrás que parece renderizado(a) em baixa resolução. 😂`,
      ],
    },
    {
      max: 31,
      emoji: '🍑',
      frases: [
        `*${display}* tem uma promessa ali atrás! Precisa trabalhar mais, mas tem base. 💪`,
        `Pouco, mas surgindo! *${display}* precisa de agachamento e fé. 🍑`,
        `*${display}* tem o embrião de uma bunda. Potencial enorme! 😏`,
        `Tem alguma coisa nascendo ali! *${display}* não desiste e vai chegar lá. 💪`,
      ],
    },
    {
      max: 51,
      emoji: '🫐',
      frases: [
        `*${display}* na média! Passável no agachamento e no rolê. 🫐`,
        `50/50! *${display}* não chama atenção mas tampona a cadeira direitinho. 😄`,
        `*${display}* mediano(a)! A bunda existe, cumpre o papel, sem drama. 😌`,
        `Na média! *${display}* não vai virar meme mas também não decepciona. 🫐`,
      ],
    },
    {
      max: 71,
      emoji: '🎯',
      frases: [
        `*${display}* bundão(ona) considerável! O grupo já aprovou sem falar nada! 👏`,
        `Acima da média! *${display}* quando vira de costas o ambiente muda. 😏`,
        `*${display}* bem servido(a) atrás! Preenche qualquer cadeira com autoridade. 🎯`,
        `O bundômetro aprova *${display}*! Tá acima da concorrência e sabe. 😏`,
      ],
    },
    {
      max: 90,
      emoji: '🏋️',
      frases: [
        `*${display}* muito abençoado(a)! Preenche qualquer cadeira e ainda sobra! 🙌`,
        `*${display}* tá no nível que causa distração quando anda à frente. 😅`,
        `Alto nível! *${display}* precisa de calça personalizada, nenhuma serve direito. 😂`,
        `*${display}* tão bem servido(a) que a calça jeans chora na hora de vestir. 💀`,
      ],
    },
    {
      max: 100,
      emoji: '🚨',
      frases: [
        `PERIGOSO(A)! *${display}* causa acidente de trânsito só de atravessar a rua! 💀`,
        `*${display}* com 99%! A calça nunca fechou direito na vida toda. 😭`,
        `*${display}* quase no máximo! O sismógrafo registra quando senta. 😂`,
        `99%! *${display}* precisaria de alvará pra circular em área pública. 🚨`,
      ],
    },
    {
      max: 101,
      emoji: '🏆',
      frases: [
        `100% BUNDUDO(A)! *${display}* é patrimônio nacional declarado! 🎊`,
        `MÁXIMO! *${display}* zerou o bundômetro! A humanidade agradece. 🏆`,
        `*${display}* chegou nos 100%! Isso não é bunda, é obra de arte. 🎊`,
        `100%! *${display}* quando entra num cômodo, a bunda entra primeiro e apresenta o dono(a). 😂👑`,
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct, '🟤');

  await sock.sendMessage(jid, {
    text: montarCartaoMedidorBrincadeira({ emoji: '🍑', titulo: 'BUNDÔMETRO', display, indicador: barra + ' *' + pct + '%*', frase }),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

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
async function handleCuzudo(sock, msg, content, jid, author, contactNames) {
  const contextInfo = content?.extendedTextMessage?.contextInfo;
  const senderJid   = msg.key.participant || msg.key.remoteJid;
  const { alvoJid, mentionedJid, nome } = await getAlvo(contextInfo, senderJid, contactNames, sock);
  const pct     = Math.floor(Math.random() * 101);
  const display = mentionedJid ? nome : author;

  const faixas = [
    {
      max: 11,
      emoji: '😇',
      frases: [
        `*${display}* santinho(a)! Nem sabe o que é isso e vai continuar assim. 😇`,
        `Zero! *${display}* corou só de ler a pergunta. Inocência pura. 🕊️`,
        `*${display}* tão recatado(a) que fechou os olhos na cena do filme. 😇`,
        `*${display}* não tem histórico nessa área. O currículo tá em branco. 😂`,
      ],
    },
    {
      max: 31,
      emoji: '🤫',
      frases: [
        `*${display}* discreto(a), mas tem uma história aí que nunca contou pro grupo. 👀`,
        `*${display}* baixo perfil, mas o olhar entregou que não é tão inocente assim. 🤫`,
        `*${display}* tem um capítulo escondido no histórico. O grupo desconfia. 😏`,
        `Pouco, mas não zero! *${display}* sabe mais do que deixa aparecer. 😬`,
      ],
    },
    {
      max: 51,
      emoji: '😏',
      frases: [
        `*${display}* na média! O grupo desconfia mas não tem prova concreta ainda. 😏`,
        `50/50! *${display}* tem umas histórias que conta pela metade e para no clímax. 😂`,
        `*${display}* mediano(a)! Fez, não arrependeu, mas também não ostenta. 😌`,
        `Na metade! *${display}* é do tipo que sabe o que fez e não conta pra ninguém. 🤫`,
      ],
    },
    {
      max: 71,
      emoji: '🔥',
      frases: [
        `*${display}* já tem fama no pedaço! Todo mundo do grupo já ouviu algo. 😂`,
        `*${display}* acima da média e sem vergonha nenhuma disso! 🔥`,
        `*${display}* tem histórias que fariam o grupo tomar água. Conta logo. 😏`,
        `O cuzômetro não mente! *${display}* tem currículo e experiência confirmada. 😂`,
      ],
    },
    {
      max: 90,
      emoji: '😈',
      frases: [
        `*${display}* nível avançado! Uma lenda viva dentro desse grupo! 😈`,
        `*${display}* tá no alto nível! As histórias que correm por aí são impressionantes. 🔥`,
        `*${display}* tem currículo extenso e referências excelentes. Impressionante. 😂`,
        `*${display}* deveria dar palestra. O nível de experiência é incomparável. 😈`,
      ],
    },
    {
      max: 100,
      emoji: '☠️',
      frases: [
        `ABSURDO! *${display}* deveria estar fichado(a) em algum lugar oficial! 💀`,
        `*${display}* com 99%! Tem um arquivo secreto que ninguém do grupo viu completo. ☠️`,
        `*${display}* quase no topo! A Interpol já ouviu falar, com certeza. 😂`,
        `99%! *${display}* tem mais histórias que a Netflix consegue produzir. 💀`,
      ],
    },
    {
      max: 101,
      emoji: '🏆',
      frases: [
        `100% CUZUDO(A)! *${display}* campeão(ã) absoluto(a)! Hall da fama eterno! 🎊`,
        `MÁXIMO! *${display}* zerou o cuzômetro! A humanidade se curva! 🏆`,
        `*${display}* chegou nos 100%! Isso vai pro livro de recordes do grupo. 🎊`,
        `100%! *${display}* não tem currículo, tem enciclopédia. Vários volumes. 😂👑`,
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];
  const barra = buildBar(pct, '🟥');

  await sock.sendMessage(jid, {
    text: montarCartaoMedidorBrincadeira({ emoji: faixa.emoji, titulo: 'CUZÔMETRO', display, indicador: barra + ' *' + pct + '%*', frase }),
    mentions: mentionedJid ? [alvoJid] : [],
  }, { quoted: msg });
}

// ─── !sexo
async function handleSexo(sock, msg, content, jid, author, contactNames) {
  if (await avisarSeSomenteGrupo(sock, msg, jid, '/sexo', 'Esta brincadeira compara você com outra pessoa marcada na conversa.')) return;

  const contextInfo  = content?.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid?.[0] || null;

  if (!mentionedJid) {
    await sock.sendMessage(jid, {
      text: '🔥 Marca alguém!\nExemplo: *!sexo @fulano*',
    }, { quoted: msg });
    return;
  }

  const senderJid = msg.key.participant || msg.key.remoteJid;
  if (await sameWhatsAppIdentity(mentionedJid, senderJid, sock, [], getAlternateSenderJids(msg))) {
    await sock.sendMessage(jid, {
      text: '😂 Narcisista! Você não pode fazer isso consigo mesmo(a)! 💀',
    }, { quoted: msg });
    return;
  }

  const nomeAlvo = await resolveDisplayName(mentionedJid, sock, contactNames);
  const pct      = Math.floor(Math.random() * 101);
  const barra    = buildBar(pct, '🟥');

  const faixas = [
    {
      max: 11,
      emoji: '😇',
      frases: [
        `*${author}* e *${nomeAlvo}* são tão inocentes que dormem de mãos dadas e acham que foi longe demais. 🕊️`,
        `*${author}* e *${nomeAlvo}* se tocaram por acidente e pediram desculpa três vezes. 😇`,
        `*${author}* mandou um "oi" pra *${nomeAlvo}* e já achou que era demais. Puro demais pra esse mundo. 💀`,
        `*${author}* e *${nomeAlvo}* acham que beijo na boca é coisa séria. É quase que literalmente nada rolou. 😂`,
      ],
    },
    {
      max: 26,
      emoji: '🥺',
      frases: [
        `*${author}* e *${nomeAlvo}* ficaram a sós uma vez e o máximo que rolou foi uma mão no joelho. 😅`,
        `*${author}* colocou a mão no ombro de *${nomeAlvo}* e os dois ficaram vermelhos. Quase nada. 🥺`,
        `*${author}* e *${nomeAlvo}* chegaram perto... mas alguém disse "tá tarde" e foi embora. Clássico. 😂`,
        `*${author}* e *${nomeAlvo}* trocaram um beijo rápido e ficaram uma semana sem se falar de vergonha. 😬`,
      ],
    },
    {
      max: 46,
      emoji: '😏',
      frases: [
        `*${author}* e *${nomeAlvo}* ficaram num canto escuro da festa. O que rolou lá, ficou lá... ou não. 😏`,
        `*${author}* e *${nomeAlvo}* "só conversaram" por duas horas com a porta fechada. Tá bom. 👀`,
        `Rolou um esquenta entre *${author}* e *${nomeAlvo}*, mas alguém deu frio na barriga na hora H. 😂`,
        `*${author}* e *${nomeAlvo}* foram "só tomar uma água" e voltaram meia hora depois com o cabelo desarrumado. 🔥`,
      ],
    },
    {
      max: 66,
      emoji: '🔥',
      frases: [
        `*${author}* e *${nomeAlvo}* têm uma história que o grupo inteiro quer ouvir mas nenhum dos dois conta completo. 🔥`,
        `*${author}* e *${nomeAlvo}* quando ficam no mesmo cômodo o termômetro sobe sozinho. 😅`,
        `*${author}* e *${nomeAlvo}* já passaram de conversa faz muito tempo. O grupo sabe, só finge que não. 😏`,
        `*${author}* sumiu com *${nomeAlvo}* numa festa e ninguém perguntou onde foram porque já sabiam. 😂🔥`,
      ],
    },
    {
      max: 81,
      emoji: '😈',
      frases: [
        `*${author}* e *${nomeAlvo}* têm mais capítulos que a bíblia e nenhum é PG-13. 😈`,
        `*${author}* e *${nomeAlvo}* quando somem juntos, o grupo já manda mensagem perguntando "vai demorar?". 😂`,
        `*${author}* e *${nomeAlvo}* têm um histórico tão longo que precisaria de índice remissivo pra organizar. 🔥`,
        `*${author}* e *${nomeAlvo}* já esgotaram o assunto em todos os cômodos possíveis. Várias vezes. 😈`,
      ],
    },
    {
      max: 96,
      emoji: '☠️',
      frases: [
        `*${author}* e *${nomeAlvo}* são lendas! As histórias chegaram no grupo antes deles. ☠️`,
        `*${author}* e *${nomeAlvo}* deveriam pagar royalties pro grupo pelo entretenimento que proporcionam. 💀`,
        `O que *${author}* e *${nomeAlvo}* já fizeram juntos daria pra envergonhar até quem acha que viu de tudo. 😂☠️`,
        `*${author}* e *${nomeAlvo}* quebraram recordes que o grupo nem sabia que existiam. A ciência registrou. 💀🔥`,
      ],
    },
    {
      max: 101,
      emoji: '🏆',
      frases: [
        `100%! *${author}* e *${nomeAlvo}* são campeões absolutos! O grupo aplaude de pé e com respeito! 🎊🏆`,
        `RECORDE HISTÓRICO! *${author}* e *${nomeAlvo}* zeraram o medidor! Isso vai pro folclore do grupo pra sempre. 💀`,
        `*${author}* e *${nomeAlvo}* chegaram nos 100%! Nesse ponto já não tem mais nada a esconder do grupo. 🎊`,
        `Máximo absoluto! *${author}* e *${nomeAlvo}* não precisam de apresentação. O currículo fala por si só. 😂👑`,
      ],
    },
  ];

  const faixa = faixas.find(f => pct < f.max);
  const frase = faixa.frases[Math.floor(Math.random() * faixa.frases.length)];

  const mensagem =
    `${faixa.emoji} *SEXÔMETRO* ${faixa.emoji}\n\n` +
    `*${author}* 🔥 *${nomeAlvo}*\n\n` +
    `${barra} *${pct}%*\n\n` +
    `_${frase}_`;

  if (pct > 60) {
    try {
      const videoPath = path.join(__dirname, '..', '..', '..', 'Audio-Image', 'comandosexo.mp4');
      const video = fs.readFileSync(videoPath);
      await sock.sendMessage(jid, {
        video,
        caption: mensagem,
        mentions: [mentionedJid],
      }, { quoted: msg });
      return;
    } catch (error) {
      console.warn('[handleSexo] Não consegui enviar o vídeo comandosexo.mp4:', error.message);
    }
  }

  await sock.sendMessage(jid, {
    text: mensagem,
    mentions: [mentionedJid],
  }, { quoted: msg });
}

// !brasileirao / !brasileirão → classificação atual do Brasileirão Série A
async function handleBrasileirao(sock, msg, jid, args = []) {
  const divisao = String(args[0] || 'A').trim().toUpperCase().replace(/^SÉRIE\s*/, '').replace(/^SERIE\s*/, '');
  const competicoes = {
    A: { nome: 'Série A', busca: /brasileirão\s*série\s*a/i },
    B: { nome: 'Série B', busca: /brasileirão\s*série\s*b/i },
    C: { nome: 'Série C', busca: /brasileirão\s*série\s*c/i },
    D: { nome: 'Série D', busca: /brasileirão\s*série\s*d/i },
  };
  const selecionada = competicoes[divisao];
  if (!selecionada) {
    await sock.sendMessage(jid, {
      text: '⚽ Escolha uma divisão válida: *!brasileirao A*, *!brasileirao B*, *!brasileirao C* ou *!brasileirao D*.',
    }, { quoted: msg });
    return;
  }

  await sock.sendMessage(jid, {
    text: `⏳ Buscando a tabela atualizada do Brasileirão ${selecionada.nome}...`,
  }, { quoted: msg });

  try {
    const configuredApiUrl = String(process.env.FUTEBOL_API_URL || process.env.BRASILEIRAO_API_URL || '').trim().replace(/\/+$/, '');
    const baseUrl = configuredApiUrl && !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(configuredApiUrl)
      ? configuredApiUrl
      : 'https://brasileirao-api-dczc.onrender.com';
    const headers = { Accept: 'application/json' };
    const apiKey = process.env.FUTEBOL_API_KEY || process.env.BRASILEIRAO_API_KEY;
    if (apiKey) headers['X-API-Key'] = apiKey;

    const grupoSolicitado = String(args[1] || '').trim();
    if (grupoSolicitado && divisao !== 'D') {
      await sock.sendMessage(jid, {
        text: 'ℹ️ O filtro por grupo está disponível para a Série D. Use *!brasileirao D A1*, por exemplo.',
      }, { quoted: msg });
      return;
    }
    const grupoQuery = grupoSolicitado ? '?group=' + encodeURIComponent(grupoSolicitado) : '';
    const tabelaRes = await fetch(`${baseUrl}/api/brasileirao/${divisao}/standings${grupoQuery}`, { headers });
    if (!tabelaRes.ok) throw new Error(`API do Brasileirão: HTTP ${tabelaRes.status}`);
    const tabelaData = await tabelaRes.json();
    if (tabelaData?.success !== true) throw new Error(tabelaData?.error?.message || 'Resposta inválida da API');

    const dados = tabelaData.data;
    let temporada = dados?.competition?.season || new Date().getFullYear();
    let etapaCBF = '';
    let urlFonteCBF = '';
    let tabelas = Array.isArray(dados?.tables) ? dados.tables : [];
    let tabela = tabelas.flatMap(grupo =>
      (Array.isArray(grupo?.entries) ? grupo.entries : []).map(row => ({
        ...row,
        grupo: grupo.name && grupo.name !== 'Classificacao geral' ? grupo.name : undefined,
      }))
    );

    // A API de terceiros deixa Série C/D vazias durante o mata-mata. Nessa situação,
    // usa a classificação publicada pela CBF em vez de responder com uma tabela inexistente.
    if (!tabela.length && ['C', 'D'].includes(divisao)) {
      const oficial = await buscarTabelaCBF(divisao, temporada);
      if (oficial?.tabelas?.length) {
        temporada = oficial.temporada;
        etapaCBF = oficial.etapa;
        urlFonteCBF = oficial.url;
        tabelas = oficial.tabelas;
        tabela = tabelas.flatMap(grupo => grupo.entries.map(row => ({ ...row, grupo: grupo.name })));
      }
    }
    if (grupoSolicitado) {
      const groupKey = value => String(value || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/^(grupo|group)\s*/i, '').replace(/[^a-z0-9]/gi, '').toUpperCase();
      const gruposDisponiveis = tabelas.map(grupo => grupo.name).filter(Boolean).join(', ');
      tabelas = tabelas.filter(grupo => groupKey(grupo.name) === groupKey(grupoSolicitado));
      tabela = tabelas.flatMap(grupo => (Array.isArray(grupo.entries) ? grupo.entries : [])
        .map(row => ({ ...row, grupo: grupo.name })));
      if (!tabela.length) {
        throw new Error('Grupo ' + grupoSolicitado + ' não encontrado na classificação da CBF' +
          (gruposDisponiveis ? ' (disponíveis: ' + gruposDisponiveis + ')' : ''));
      }
    }
    if (!tabela.length) {
      throw new Error(`Nenhuma classificação disponível para a Série ${divisao} na API nem na CBF`);
    }
    const texto = formatarClassificacaoBrasileirao({
      divisao,
      nomeDivisao: selecionada.nome,
      temporada,
      etapaCBF,
      tabela,
      urlFonteCBF,
      consultadoEm: new Date(),
    });
    await enviarMensagemSemCartao(sock, jid, { text: texto }, { quoted: msg });
  } catch (err) {
    console.error(`[brasileirao-${divisao.toLowerCase()}] Erro ao buscar tabela:`, err.message);
    await sock.sendMessage(jid, {
      text: `❌ Não consegui carregar a classificação do Brasileirão ${selecionada.nome} agora. A fonte de dados pode estar indisponível; tente novamente mais tarde.`,
    }, { quoted: msg });
  }
}

async function handleWorldCup(sock, msg, jid, args = []) {
  const querGrupos = args[0] && ['grupos', 'grupo', 'fase-de-grupos', 'classificacao', 'classificação'].includes(args[0].toLowerCase());
  if (querGrupos) return handleWorldCupGroups(sock, msg, jid);

  return handleWorldCupKnockout(sock, msg, jid);
}

function formatarCartaoCopa(titulo, linhas = []) {
  const corpo = (Array.isArray(linhas) ? linhas : [linhas])
    .filter(linha => !/^━{3,}$/u.test(String(linha ?? '').trim()));
  return formatarCartaoTicoOrnamentado(titulo, corpo);
}

async function handleWorldCupGroups(sock, msg, jid) {
  await sock.sendMessage(jid, {
    text: '⏳ Buscando dados da Copa 2026...',
  }, { quoted: msg });

  try {
    const res = await fetch('https://api.football-data.org/v4/competitions/WC/standings', {
      headers: {
        'X-Auth-Token': process.env.FOOTBALL_API_KEY,
        'Accept': 'application/json',
      },
    });

    const data = await res.json();

    if (!data?.standings) throw new Error('Sem dados');

    const linhas = ['🇺🇸🇨🇦🇲🇽 EUA • Canadá • México'];

    for (const grupo of data.standings) {
      const letra = String(grupo.group || '').replace('GROUP_', '');
      linhas.push('', '🔷 *GRUPO ' + letra + '*');

      for (const row of grupo.table || []) {
        const saldo = row.goalsFor - row.goalsAgainst;
        const saldoStr = saldo >= 0 ? '+' + saldo : String(saldo);
        const medal = ['🥇', '🥈', '🥉', '4️⃣'][row.position - 1] ?? String(row.position) + '.';

        linhas.push(
          medal + ' *' + row.team.name + '*',
          '   ' + row.playedGames + 'J • ' + row.won + 'V ' + row.draw + 'E ' +
            row.lost + 'D • ' + row.goalsFor + ':' + row.goalsAgainst +
            ' (' + saldoStr + ') • *' + row.points + 'pts*'
        );
      }
    }

    linhas.push('', '🔄 _' + formatarDataHora(new Date()) + '_');
    await sock.sendMessage(jid, {
      text: formatarCartaoCopa('⚽ COPA DO MUNDO 2026', linhas),
    }, { quoted: msg });

  } catch (err) {
    console.error('[worldcup-groups] Erro ao buscar dados:', err.message);
    await sock.sendMessage(jid, {
      text: formatarCartaoCopa('❌ FALHA AO CONSULTAR A COPA', [
        'Não foi possível buscar os dados da Copa agora. Tente novamente em instantes!',
      ]),
    }, { quoted: msg });
  }
}

const STAGE_PRIORITY = {
  LAST_32: 0, ROUND_OF_32: 0,
  LAST_16: 1, ROUND_OF_16: 1,
  QUARTER_FINALS: 2,
  SEMI_FINALS: 3,
  THIRD_PLACE: 4,
  FINAL: 5,
};
const STAGE_LABELS = {
  LAST_32: '🔥 *DEZESSEIS-AVOS DE FINAL*',
  ROUND_OF_32: '🔥 *DEZESSEIS-AVOS DE FINAL*',
  LAST_16: '🔥 *OITAVAS DE FINAL*',
  ROUND_OF_16: '🔥 *OITAVAS DE FINAL*',
  QUARTER_FINALS: '⚡ *QUARTAS DE FINAL*',
  SEMI_FINALS: '🔥 *SEMIFINAIS*',
  THIRD_PLACE: '🥉 *DISPUTA DE 3º LUGAR*',
  FINAL: '🏆 *FINAL*',
};

function labelFor(stage) {
  return STAGE_LABELS[stage] || `🔥 *${stage.replace(/_/g, ' ')}*`;
}

function formatMatchLine(match) {
  const home = match.homeTeam?.name || 'A definir';
  const away = match.awayTeam?.name || 'A definir';
  const status = match.status;

  if (status === 'FINISHED') {
    const ft = match.score.fullTime;
    const golsCasa = ft.home ?? ft.homeTeam ?? 0;
    const golsFora = ft.away ?? ft.awayTeam ?? 0;
    let linha = `${home} *${golsCasa}-${golsFora}* ${away}`;

    if (match.score.duration === 'PENALTY_SHOOTOUT' && match.score.penalties) {
      const p = match.score.penalties;
      const penCasa = p.home ?? p.homeTeam;
      const penFora = p.away ?? p.awayTeam;
      linha += ` _(pên. ${penCasa}-${penFora})_`;
    } else if (match.score.duration === 'EXTRA_TIME') {
      linha += ` _(prorrogação)_`;
    }

    if (match.score.winner === 'HOME_TEAM' || match.score.winner === 'AWAY_TEAM') linha += ' ✅';
    return linha;
  }

  if (status === 'IN_PLAY' || status === 'PAUSED') {
    const ft = match.score.fullTime || {};
    return `🔴 *AO VIVO* — ${home} ${ft.home ?? 0}-${ft.away ?? 0} ${away}`;
  }

  const data = formatarDataHora(match.utcDate, {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  return `${home} 🆚 ${away}  _(🗓️ ${data})_`;
}

async function handleWorldCupKnockout(sock, msg, jid) {
  await sock.sendMessage(jid, {
    text: '⏳ Buscando a fase eliminatória da Copa 2026...',
  }, { quoted: msg });

  try {
    const res = await fetch('https://api.football-data.org/v4/competitions/WC/matches', {
      headers: {
        'X-Auth-Token': process.env.FOOTBALL_API_KEY,
        'Accept': 'application/json',
      },
    });

    const data = await res.json();
    if (!data?.matches) throw new Error('Sem dados');

    const jogosMataMata = data.matches.filter(m => m.stage && m.stage !== 'GROUP_STAGE');

    if (jogosMataMata.length === 0) {
      await sock.sendMessage(jid, {
        text: formatarCartaoCopa('⚽ MATA-MATA AINDA NÃO INICIADO', [
          'A Copa ainda está na fase de grupos. Use *!worldcup grupos* para ver a classificação.',
        ]),
      }, { quoted: msg });
      return;
    }

    const porFase = {};
    for (const m of jogosMataMata) {
      (porFase[m.stage] ??= []).push(m);
    }

    const stagesEncontrados = Object.keys(porFase).sort(
      (a, b) => (STAGE_PRIORITY[a] ?? 99) - (STAGE_PRIORITY[b] ?? 99)
    );

    const linhas = [];
    for (const stage of stagesEncontrados) {
      linhas.push('', labelFor(stage));
      for (const jogo of porFase[stage]) {
        linhas.push(formatMatchLine(jogo));
      }
    }

    linhas.push('', '🔄 _' + formatarDataHora(new Date()) + '_');
    await sock.sendMessage(jid, {
      text: formatarCartaoCopa('⚽ COPA DO MUNDO 2026 — MATA-MATA', linhas),
    }, { quoted: msg });

  } catch (err) {
    console.error('[worldcup-knockout] Erro ao buscar dados:', err.message);
    await sock.sendMessage(jid, {
      text: formatarCartaoCopa('❌ FALHA AO CONSULTAR MATA-MATA', [
        'Não foi possível buscar os dados do mata-mata agora. Tente novamente em instantes!',
      ]),
    }, { quoted: msg });
  }
}


// ─── Mini-jogos extras (comandos independentes e sem dependência externa) ───
const MINI_GAMES = {
  sorte: {
    titulo: '🍀 TESTE DA SORTE',
    cartaoTico: true,
    gerar: () => {
      const n = 1 + Math.floor(Math.random() * 100);
      const faixa = n >= 80 ? 'alta' : n >= 45 ? 'media' : 'baixa';
      const mensagensOriginais = {
        alta: '✨ O universo está do seu lado!',
        media: '🙂 Pode ser um bom dia, mas não vacile.',
        baixa: '🫣 Melhor não apostar tudo hoje.',
      };
      const alternativas = [mensagensOriginais[faixa], ...SORTE_EXTRA[faixa]];
      const interpretacao = alternativas[Math.floor(Math.random() * alternativas.length)];
      const classificacoes = {
        alta: 'MARÉ DE SORTE',
        media: 'SORTE MODERADA',
        baixa: 'DIA DE CAUTELA',
      };
      return [
        `🎲 *Índice sorteado:* ${n}%`,
        `🏷️ *Faixa:* ${classificacoes[faixa]}`,
        '',
        '✨ *Interpretação:*',
        interpretacao,
        '',
        '_Resultado aleatório, apenas para entretenimento._',
      ].join('\n');
    },
  },
  mimica: {
    titulo: '🎭 MÍMICA RELÂMPAGO',
    cartaoTico: true,
    somenteGrupo: true,
    comando: '/mimica',
    gerar: () => {
      const itens = [
        'um pinguim tentando voar', 'um robô sem bateria', 'uma galinha atravessando a rua',
        'um zumbi dançando', 'alguém pisando em LEGO', 'um gato derrubando um copo',
        'um goleiro defendendo pênalti', 'um alienígena usando elevador',
        'um bebê descobrindo limão', 'um turista perdido',
        ...MIMICAS_EXTRA,
      ];
      const desafio = itens[Math.floor(Math.random() * itens.length)];
      return [
        '🎬 *DESAFIO SORTEADO:*',
        `👉 *${desafio}*`,
        '',
        '📋 *Como jogar:*',
        'Faça a mímica sem falar e deixe o grupo adivinhar.',
      ].join('\n');
    },
  },
  animal: {
    titulo: '🐾 QUAL É O ANIMAL?',
    cartaoTico: true,
    gerar: (nome, caption, { isGroup } = {}) => {
      const itens = [
        ['Tenho uma tromba enorme e orelhas grandes.', 'Elefante'],
        ['Sou conhecido por mudar de cor.', 'Camaleão'],
        ['Durmo de cabeça para baixo.', 'Morcego'],
        ['Tenho três corações.', 'Polvo'],
        ['Sou o animal terrestre mais rápido.', 'Guepardo'],
        ['Carrego minha casa nas costas e ando devagar.', 'Caracol'],
        ['Sou um mamífero que põe ovos e tenho bico.', 'Ornitorrinco'],
        ['Posso regenerar partes do meu corpo.', 'Axolote'],
        ...ANIMAIS_EXTRA.map(([animal, pista]) => [pista, animal]),
      ];
      const x = itens[Math.floor(Math.random() * itens.length)];
      return [
        '🔍 *PISTA:*',
        `_${x[0]}_`,
        '',
        isGroup ? '💬 Enviem seus palpites no grupo!' : '🤔 Tente adivinhar antes de abrir o gabarito.',
        `🔒 *Gabarito:* ||${x[1]}||`,
      ].join('\n');
    },
  },
  superpoder: {
    titulo: '🦸 SEU SUPERPODER',
    gerar: () => { const p=['ficar invisível por 10 segundos','teletransportar-se, mas só para lugares com fila','ler pensamentos, mas apenas de gatos','controlar o clima dentro de um banheiro','voar a 30 centímetros do chão','parar o tempo por 5 segundos por dia','falar todos os idiomas, mas cantando','duplicar qualquer lanche uma vez por semana','prever o passado com 2 minutos de atraso','transformar água em refrigerante sem gás']; return `Seu superpoder aleatório seria: *${p[Math.floor(Math.random()*p.length)]}* 🦸`; },
  },
  vilao: {
    titulo: '🦹 SEU NOME DE VILÃO',
    gerar: (nome) => { const a=['Doutor','Capitão','Barão','Mestre','Conde','General','Professor']; const b=['Caos','Wi-Fi Fraco','Lag','Soneca',' boleto','Miojo','Ctrl+Z','Spoiler','Chinelo']; const c=['Sombrio','Supremo','Implacável','do Apocalipse','Invisível','Desconectado']; return `A identidade secreta de *${nome}* é:\n🦹 *${a[Math.floor(Math.random()*a.length)]} ${b[Math.floor(Math.random()*b.length)].trim()} ${c[Math.floor(Math.random()*c.length)]}*`; },
  },
  heroi: {
    titulo: '🦸 IDENTIDADE DE HERÓI',
    gerar: (nome) => { const p=['Defensor dos Pets','Guardião do Último Pedaço','Mestre do Controle Remoto','Protetor do Sono','Vingador do Pix','Sentinela do Churrasco','Lenda do Wi-Fi','Salvador dos Prazos','Campeão da Soneca','Guardião da Geladeira']; return `*${nome}* foi escolhido(a) para ser o(a) *${p[Math.floor(Math.random()*p.length)]}*! 🦸‍♀️`; },
  },
  previsao: {
    titulo: '🔮 PREVISÃO DO FUTURO',
    cartaoTico: true,
    gerar: () => {
      const p = [
        'você vai rir de algo totalmente aleatório', 'uma mensagem inesperada vai chegar',
        'você encontrará algo que achava perdido', 'um lanche delicioso cruzará seu caminho',
        'alguém vai lembrar de você hoje', 'uma pequena sorte vai melhorar seu dia',
        'você vai adiar uma tarefa e se arrepender', 'seu próximo meme será certeiro',
        'uma boa ideia aparecerá no banho', 'você precisará escolher entre dormir e continuar online',
        ...PREVISOES_EXTRA,
      ];
      const mensagem = p[Math.floor(Math.random() * p.length)];
      return [
        '✨ *MENSAGEM DO DESTINO:*',
        `_${mensagem}_`,
        '',
        '_Conteúdo fictício e aleatório, apenas para diversão._',
      ].join('\n');
    },
  },
  segredo: {
    titulo: '🤫 SEGREDO ALEATÓRIO',
    cartaoTico: true,
    gerar: (nome, caption, { isGroup } = {}) => {
      const p = isGroup ? [
        'alguém aqui ensaia discussões no banho',
        'tem gente que diz “tô chegando” sem ter saído de casa',
        'alguém já abriu a geladeira três vezes esperando novidade',
        'uma pessoa daqui responde mentalmente e esquece de digitar',
        'tem alguém que lê a mensagem pela notificação e finge que não viu',
        'alguém já riu de uma piada antes de entender',
        'uma pessoa daqui promete dormir cedo e perde para os vídeos',
        ...SEGREDOS_EXTRA,
      ] : [
        'você ensaia discussões no banho',
        'você já disse “tô chegando” sem ter saído de casa',
        'você já abriu a geladeira três vezes esperando novidade',
        'você responde mentalmente e esquece de digitar',
        'você já leu uma mensagem pela notificação e fingiu que não viu',
        'você já riu de uma piada antes de entender',
        'você promete dormir cedo e perde para os vídeos',
      ];
      const segredo = p[Math.floor(Math.random() * p.length)];
      return [
        '🚨 *REVELAÇÃO FICTÍCIA:*',
        `${segredo}.`,
        '',
        '_Segredo inventado para a brincadeira; não é uma informação real sobre ninguém._',
      ].join('\n');
    },
  },
  detetive: {
    titulo: '🕵️ CASO DO DETETIVE',
    gerar: () => { const p=[['Um homem entra na chuva sem guarda-chuva, mas nenhum cabelo fica molhado. Por quê?','Ele é careca.'],['O que fica mais molhado quanto mais seca?','A toalha.'],['Tenho cidades, mas não casas; rios, mas não água. O que sou?','Um mapa.'],['Quanto mais você tira, maior eu fico. O que sou?','Um buraco.'],['Tem dentes, mas não morde. O que é?','Um pente.']]; const x=p[Math.floor(Math.random()*p.length)]; return `🔎 *Caso:* ${x[0]}\n\nPense antes de abrir a resposta: ||${x[1]}||`; },
  },
  sobrevivencia: {
    titulo: '🏝️ DESAFIO DE SOBREVIVÊNCIA',
    gerar: (nome, caption, { isGroup } = {}) => { const c=[['uma ilha deserta','um canivete, uma garrafa de água e um cobertor'],['um apocalipse zumbi','uma mochila, um rádio e um pacote de bolacha'],['um planeta alienígena','um mapa, uma lanterna e um comunicador quebrado'],['uma floresta à noite','uma bússola, uma corda e fósforos']]; const x=c[Math.floor(Math.random()*c.length)]; return `🏝️ Você acordou em *${x[0]}*. Pode levar só um item: *${x[1]}*.\n\n${isGroup ? 'Qual você escolheria? Defenda sua escolha para o grupo!' : 'Qual item você escolheria? Explique sua estratégia aqui na conversa.'}`; },
  },
  campeonato: {
    titulo: '🏆 CAMPEONATO IMPROVÁVEL',
    gerar: (nome, caption, { isGroup } = {}) => { const a=['um pato','um ninja sonolento','um robô aspirador','um hamster atleta','um avô de chinelo','um polvo cozinheiro','um pombo executivo']; const b=['uma corrida de carrinho de mercado','uma competição de dança','um campeonato de esconde-esconde','uma batalha de karaokê','uma disputa de pedra-papel-tesoura','uma prova de culinária']; let primeiro=a[Math.floor(Math.random()*a.length)]; let segundo=a[Math.floor(Math.random()*a.length)]; while(segundo===primeiro) segundo=a[Math.floor(Math.random()*a.length)]; return `🏆 Na final de *${b[Math.floor(Math.random()*b.length)]}*, quem vence?\n🥇 ${primeiro}\n🆚 ${segundo}\n\n${isGroup ? 'O grupo decide!' : 'Qual dos dois você escolheria como vencedor?'}`; },
  },
  dilema: {
    titulo: '⚖️ DILEMA IMPOSSÍVEL',
    gerar: () => { const p=['ficar sem música por um mês OU sem vídeos por um mês?','sempre chegar 20 minutos cedo OU 10 minutos atrasado?','ter bateria infinita OU internet infinita?','comer sua comida favorita todo dia OU nunca mais comer a mesma coisa duas vezes?','poder voltar 10 segundos no tempo OU pausar o tempo por 10 segundos?','só poder sussurrar OU só poder cantar?','perder todas as fotos OU todas as mensagens antigas?','ter que dizer tudo rimando OU dançar ao ouvir seu nome?']; return `🤔 *Você prefere:*\n\n${p[Math.floor(Math.random()*p.length)]}\n\nEscolha e explique o motivo!`; },
  },
  palavra: {
    titulo: '🔤 PALAVRA EMBARALHADA',
    gerar: () => { const w=['banana','planeta','janela','teclado','abacaxi','girassol','caderno','pipoca','dragao','sorvete']; const original=w[Math.floor(Math.random()*w.length)]; let chars=original.split(''); for(let i=chars.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[chars[i],chars[j]]=[chars[j],chars[i]];} if(chars.join('')===original) chars.reverse(); return `🔤 Desembaralhe esta palavra:\n\n*${chars.join(' ').toUpperCase()}*\n\nDica: tem ${original.length} letras. (Resposta: ||${original}||)`; },
  },
  memoria: {
    titulo: '🧠 TESTE DE MEMÓRIA',
    gerar: () => { const all=['🍎','🚗','🌙','🐶','⚽','🎸','🍕','🌵','🚀','🦋']; const x=all.sort(()=>Math.random()-.5).slice(0,5); return `🧠 Memorize esta sequência por 10 segundos e depois tente repeti-la sem olhar:\n\n${x.join('  ')}\n\n_Não vale voltar para conferir!_`; },
  },
};

async function handleMiniGame(sock, msg, jid, gameKey, author = 'Jogador', caption = '') {
  const game = MINI_GAMES[gameKey];
  if (!game) {
    await sock.sendMessage(jid, { text: '❌ Esse mini-jogo não existe. Confira o comando em !menujogos.' }, { quoted: msg });
    return;
  }
  if (game.somenteGrupo && await avisarSeSomenteGrupo(
    sock,
    msg,
    jid,
    game.comando || `/${gameKey}`,
    'A mímica precisa de outras pessoas para assistir e tentar adivinhar a encenação.'
  )) return;

  const nome = String(author || 'Jogador').replace(/[*_`]/g, '').slice(0, 40);
  const isGroup = isGroupChat(jid);
  try {
    const resultado = game.gerar(nome, caption, { isGroup });
    const texto = game.cartaoTico
      ? montarCartaoJogo(game.titulo, resultado)
      : `╭─ ${game.titulo} ─╮\n\n${resultado}\n\n╰──────────────╯`;
    await sock.sendMessage(jid, { text: texto }, { quoted: msg });
  } catch (err) {
    console.error(`[mini-game:${gameKey}]`, err);
    await sock.sendMessage(jid, { text: '⚠️ Não consegui iniciar esse jogo agora. Tente novamente.' }, { quoted: msg });
  }
}

module.exports = {
  MORTES_ADICIONAIS,
  CAUSAS_MORTE,
  handleMiniGame,
  handleTapa,
  handleMatar,
  handleGay,
  handleHetero,
  handleGado,
  handleLesbica,
  handleAura,
  handleDado,
  handleMoeda,
  handle8ball,
  handleShip,
  handleRolar,
  handleXingar,
  handleElogio,
  handleCrush,
  handleCantada,
  handleSafadeza,
  handleTiro,
  handleMorte,
  handleRoletaRussa,
  handleRoletaRussa2,
  handleRoletaRussa3,
  handleFalta,
  handleBaterFalta,
  handleEuNunca,
  handleAnagrama,
  handlePpt,
  handleVerdadeOuDesafio,
  handleConfissao,
  handleJulgamento,
  handlePodre,
  handleFrango,
  handleMaldizer,
  handleFortuna,
  handleCompatibilidade,
  handleTrans,
  handleCorno,
  handlePeitudo,
  handlePauzudo,
  handleBundudo,
  handleGordo,
  handleCuzudo,
  handleSexo,
  handleBucetudo,
  handleBrasileirao,
  handleWorldCup,
  handleWorldCupGroups,
  handleWorldCupKnockout,
};