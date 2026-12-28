'use strict';

const { montarCartaoJogo } = require('../cartao-jogo');
const { OITO_BALL_EXTRA, DADO_EXTRA, MOEDA_EXTRA } = require('../brincadeiras-futebol-extra');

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
  const texto = [
    '┏┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┓',
    '┋✦ 🎱 BOLA 8 MÁGICA ✦',
    '┗┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┛',
    `┋• ❓ *Pergunta:* ${caption.trim()}`,
    `┋• 🔮 *Resposta:* ${resp}`,
    '┗━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join('\n');
  await sock.sendMessage(jid, { text: texto }, { quoted: msg });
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

module.exports = { handleDado, handleMoeda, handle8ball, handleRolar };
