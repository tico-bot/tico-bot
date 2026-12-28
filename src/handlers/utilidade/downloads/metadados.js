'use strict';

const { getYtDlpArgs, ytDlp } = require('./binarios');

function parseYtDlpJson(stdout) {
  const lines = String(stdout || '').split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(lines[i]);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return null;
}

function getMusicNotFoundMessage(nome) {
  const titulo = String(nome || '').trim();
  return [
    '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓',
    '┋✦ 🔎 NÃO ENCONTREI ESSA MÚSICA ✦',
    '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛',
    '┋• Não encontrei áudio para *"' + titulo + '"*.',
    '┋• Pesquise pelo título e pelo artista para facilitar a busca!',
    '┗━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join(String.fromCharCode(10));
}

function getYtDlpUserError(stderr, fallback, { cookiesProvided = false, retriedWithoutCookies = false } = {}) {
  const message = String(stderr || '');
  if (/sign in to confirm|login_required|confirm you.re not a bot/i.test(message)) {
    if (retriedWithoutCookies) {
      return '❌ *YOUTUBE TEMPORARIAMENTE INDISPONÍVEL*\nNão consegui acessar esta música agora. Aguarde um pouco e tente novamente ou pesquise outra faixa.';
    }
    if (cookiesProvided) {
      return '⚠️ *SESSÃO DO YOUTUBE RECUSADA*\nO servidor não validou YOUTUBE_COOKIES. Atualize com uma exportação recente de cookies no formato Netscape.';
    }
    return '⚠️ *O YOUTUBE EXIGE AUTENTICAÇÃO*\nYOUTUBE_COOKIES não está configurado no ambiente do bot. Configure cookies recentes no formato Netscape.';
  }
  if (/HTTP Error 429|too many requests|this content isn.t available, try again later/i.test(message)) {
    return '⏳ *LIMITE DE BUSCAS ATINGIDO*\nO YouTube limitou temporariamente as solicitações do servidor. Aguarde cerca de 1 minuto antes de tentar novamente.';
  }
  if (/po.?token|bot.?guard|HTTP Error 403|forbidden/i.test(message)) {
    return '❌ *O YOUTUBE BLOQUEOU O ACESSO AO ÁUDIO*\nPode ser uma restrição temporária do serviço ou da sessão utilizada pelo Tico.';
  }
  return fallback;
}

// Lê metadados via yt-dlp (não bloqueia o fluxo principal)
async function fetchMeta(ytdlp, link, extraArgs = [], options = {}) {
  const args = [...getYtDlpArgs(), '--no-playlist', '--skip-download', '--print-json', '-o', 'dummy', ...extraArgs, link];
  const { ok, stdout } = await ytDlp(ytdlp, args, 15000, options);
  if (!ok || !stdout) return null;
  try { return JSON.parse(stdout.trim()); } catch { return null; }
}

module.exports = { parseYtDlpJson, getMusicNotFoundMessage, getYtDlpUserError, fetchMeta };
