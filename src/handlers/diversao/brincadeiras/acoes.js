'use strict';

const fs   = require('fs');
const path = require('path');
const { resolveDisplayName, getParticipantJids } = require('../../../utils/identity');
const { logError } = require('../../../utils/logging');
const MORTES_ADICIONAIS = require('../brincadeiras-mortes');
const { montarCartaoJogo } = require('../cartao-jogo');
const { TIROS_EXTRA } = require('../tiro-extra');
const { formatarCartaoTicoOrnamentado } = require('../../../utils/mensagens');
const { FRASES_TAPA } = require('../tapa-frases');
const { FRASES_MATAR } = require('../matar-frases');

const { getAlvo, avisarSeSomenteGrupo } = require('./comum');

const VIDEO_TAPA_PATH = path.resolve(__dirname, '..', '../../../Audio-Image/tapa.mp4');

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

module.exports = {
  handleTapa,
  handleMatar,
  handleTiro,
  CAUSAS_MORTE,
  handleMorte,
  handleRoletaRussa,
  handleRoletaRussa2,
  handleRoletaRussa3,
};
