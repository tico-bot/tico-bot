'use strict';

const { resolveDisplayName } = require('../../../utils/identity');

async function getAlvo(contextInfo, senderJid, contactNames, sock) {
  const mentionedJid = contextInfo?.mentionedJid?.[0] || null;
  const alvoJid = mentionedJid || senderJid;
  const nome = await resolveDisplayName(alvoJid, sock, contactNames);
  return { alvoJid, mentionedJid, nome };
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

module.exports = { getAlvo, isGroupChat, avisarSeSomenteGrupo, buildBar, montarCartaoMedidorBrincadeira };
