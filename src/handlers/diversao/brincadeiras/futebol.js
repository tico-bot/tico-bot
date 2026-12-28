'use strict';

const { resolveDisplayName } = require('../../../utils/identity');
const { formatarCartaoTicoOrnamentado } = require('../../../utils/mensagens');
const { FALTAS_EXTRA, BATER_FALTA_EXTRA } = require('../brincadeiras-futebol-extra');

const { avisarSeSomenteGrupo } = require('./comum');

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

module.exports = { handleFalta, handleBaterFalta };
