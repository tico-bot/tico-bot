'use strict';

const { compactarCabecalhoCartaoTico } = require('../../../utils/mensagens');

function formatMeta(meta, sourceLink = '') {
  if (!meta) return '';
  const parts = [
    '📥 *DOWNLOAD CONCLUÍDO*',
    '📍 *Plataforma:* ' + detectarPlataforma(sourceLink),
  ];
  if (meta.title)      parts.push(`📌 *Título:* ${meta.title}`);
  if (meta.uploader || meta.channel) parts.push(`👤 *Canal:* ${meta.uploader || meta.channel}`);
  if (meta.duration)   parts.push(`⏱️ *Duração:* ${Math.floor(meta.duration/60)}:${String(meta.duration%60).padStart(2,'0')}`);
  if (meta.view_count) parts.push(`👁️ *Visualizações:* ${Number(meta.view_count).toLocaleString('pt-BR')}`);
  return parts.join('\n') + '\n\n';
}

const SIZE_LIMIT = 64 * 1024 * 1024;

const MOLDURA_DOWNLOAD_SUPERIOR = '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓';

const MOLDURA_DOWNLOAD_INFERIOR = '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛';

const SEPARADOR_DOWNLOAD = '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━';

function formatarMensagemDownloadCompacta(texto) {
  const linhas = String(texto ?? '').replace(/\r/gu, '').split('\n');
  const indiceTitulo = linhas.findIndex(linha => linha.trim());
  if (indiceTitulo < 0) return '';

  const titulo = linhas[indiceTitulo].trim().replace(/\*/gu, '').replace(/\s+/gu, ' ');
  const corpo = linhas.slice(indiceTitulo + 1).map(linha => {
    const valor = linha.trim();
    return valor ? (valor.startsWith('┋') ? valor : '┋• ' + valor) : '┋';
  });
  while (corpo.length && corpo[0] === '┋') corpo.shift();
  while (corpo.length && corpo[corpo.length - 1] === '┋') corpo.pop();

  return [
    MOLDURA_DOWNLOAD_SUPERIOR,
    '┋✦ ' + titulo + ' ✦',
    MOLDURA_DOWNLOAD_INFERIOR,
    ...corpo,
    SEPARADOR_DOWNLOAD,
  ].join('\n');
}

function formatarMensagemAudio(texto) {
  // Deixa o socket global do Tico aplicar o cabeçalho visual padrão.
  return String(texto ?? '');
}

function buildPlayMp4Caption(meta, pending, fileSizeBytes) {
  const titulo = meta?.title || pending?.titulo || pending?.nome || '—';
  const autor = meta?.uploader || meta?.channel || meta?.artist || null;
  const album = meta?.album || null;
  const durSec = meta?.duration || 0;
  const durStr = durSec ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : null;
  const views = meta?.view_count ? Number(meta.view_count).toLocaleString('pt-BR') : null;
  const likes = meta?.like_count ? Number(meta.like_count).toLocaleString('pt-BR') : null;
  const comments = meta?.comment_count ? Number(meta.comment_count).toLocaleString('pt-BR') : null;
  const width = meta?.width && meta?.height ? `${meta.width}x${meta.height}` : null;
  const fps = meta?.fps ? `${meta.fps} fps` : null;
  const fileSize = fileSizeBytes ? `${(fileSizeBytes / 1024 / 1024).toFixed(1)} MB` : null;
  const tags = meta?.tags?.length ? meta.tags.slice(0, 5).map(tag => `#${tag}`).join(' ') : null;
  const uploadDate = meta?.upload_date
    ? `${meta.upload_date.slice(6, 8)}/${meta.upload_date.slice(4, 6)}/${meta.upload_date.slice(0, 4)}`
    : null;
  const videoUrl = meta?.webpage_url || null;

  let caption = '🎬 *VÍDEO PRONTO*\n\n📍 *Plataforma:* YouTube\n';
  caption += `🎵 *Título:* ${titulo}\n`;
  if (autor) caption += `👤 *Artista/Canal:* ${autor}\n`;
  if (album) caption += `💿 *Álbum:* ${album}\n`;
  if (durStr) caption += `⏱️ *Duração:* ${durStr}\n`;
  if (uploadDate) caption += `📅 *Postado em:* ${uploadDate}\n`;
  if (width) caption += `🎞️ *Resolução:* ${width}\n`;
  if (fps) caption += `⚡ *FPS:* ${fps}\n`;
  if (fileSize) caption += `💾 *Tamanho:* ${fileSize}\n`;
  if (views || likes || comments) caption += `\n`;
  if (views) caption += `👁️ *Views:* ${views}\n`;
  if (likes) caption += `❤️ *Curtidas:* ${likes}\n`;
  if (comments) caption += `💬 *Comentários:* ${comments}\n`;
  if (tags) caption += `\n🏷️ *Tags:* ${tags}\n`;
  if (videoUrl) caption += `\n🔗 ${videoUrl}`;

  return compactarCabecalhoCartaoTico(formatarMensagemDownloadCompacta(caption));
}

// tmpPath/safeDel ficam definidos uma única vez, mais abaixo no arquivo
// (perto de limparTmpAntigos), usando a subpasta dedicada piroquinhas-tmp/.

// ─── Caption builder genérico ────────────────────────────────────────────────
function detectarPlataforma(sourceLink = '') {
  if (/tiktok/i.test(sourceLink))                  return '🎵 TikTok';
  if (/instagram/i.test(sourceLink))               return '📸 Instagram';
  if (/youtube\.com|youtu\.be/i.test(sourceLink))  return '▶️ YouTube';
  if (/twitter\.com|x\.com/i.test(sourceLink))     return '🐦 Twitter/X';
  if (/pinterest|pin\.it/i.test(sourceLink))       return '📌 Pinterest';
  if (/facebook|fb\.com/i.test(sourceLink))        return '📘 Facebook';
  if (/soundcloud/i.test(sourceLink))              return '🔊 SoundCloud';
  if (/spotify/i.test(sourceLink))                 return '🎧 Spotify';
  return '🌐 Web';
}

function buildCaption(meta, { fileSizeBytes, sourceLink, header, title = 'DOWNLOAD CONCLUÍDO', extraLines = [], fallbackTitulo } = {}) {
  const titulo     = meta?.title || fallbackTitulo || meta?.description?.slice(0, 100) || '—';
  const autor      = meta?.uploader || meta?.channel || meta?.artist || meta?.creator || meta?.uploader_id || null;
  const album      = meta?.album || null;
  const durSec     = meta?.duration || 0;
  const durStr     = durSec ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : null;
  const views      = meta?.view_count    ? Number(meta.view_count).toLocaleString('pt-BR')    : null;
  const likes      = meta?.like_count    ? Number(meta.like_count).toLocaleString('pt-BR')    : null;
  const comments   = meta?.comment_count ? Number(meta.comment_count).toLocaleString('pt-BR') : null;
  const shares     = meta?.repost_count  ? Number(meta.repost_count).toLocaleString('pt-BR')  : null;
  const width      = meta?.width && meta?.height ? `${meta.width}x${meta.height}` : null;
  const fps        = meta?.fps           ? `${meta.fps} fps`                                  : null;
  const fileSize   = fileSizeBytes       ? `${(fileSizeBytes / 1024 / 1024).toFixed(1)} MB`   : null;
  const tags       = meta?.tags?.length  ? meta.tags.slice(0, 5).map(t => `#${t}`).join(' ') : null;
  const uploadDate = meta?.upload_date
    ? `${meta.upload_date.slice(6,8)}/${meta.upload_date.slice(4,6)}/${meta.upload_date.slice(0,4)}`
    : null;
  const videoUrl = meta?.webpage_url || sourceLink || null;
  const platform = detectarPlataforma(sourceLink);

  let txt = `📥 *${title}*\n\n📍 *Plataforma:* ${String(header || platform).replace(/\*/g, '').trim()}\n`;
  for (const linha of extraLines) txt += `${linha}\n`;
  txt += `📌 *Título:* ${titulo}\n`;
  if (autor)      txt += `👤 *Canal/Autor:* ${autor}\n`;
  if (album)      txt += `💿 *Álbum:* ${album}\n`;
  if (durStr)     txt += `⏱️ *Duração:* ${durStr}\n`;
  if (uploadDate) txt += `📅 *Postado em:* ${uploadDate}\n`;
  if (width)      txt += `🎞️ *Resolução:* ${width}\n`;
  if (fps)        txt += `⚡ *FPS:* ${fps}\n`;
  if (fileSize)   txt += `💾 *Tamanho:* ${fileSize}\n`;
  if (views || likes || comments || shares) txt += `\n`;
  if (views)    txt += `👁️ *Views:* ${views}\n`;
  if (likes)    txt += `❤️ *Curtidas:* ${likes}\n`;
  if (comments) txt += `💬 *Comentários:* ${comments}\n`;
  if (shares)   txt += `🔁 *Compartilhamentos:* ${shares}\n`;
  if (tags)     txt += `\n🏷️ *Tags:* ${tags}\n`;
  if (videoUrl) txt += `\n🔗 ${videoUrl}`;
  return txt;
}

const buildVideoCaption  = (meta, fileSizeBytes, sourceLink) =>
  buildCaption(meta, { fileSizeBytes, sourceLink, title: 'DOWNLOAD CONCLUÍDO' });

const buildRecCaption    = (meta, fileSizeBytes, sourceLink) =>
  buildCaption(meta, { fileSizeBytes, sourceLink, title: 'RECORTE PRONTO', extraLines: ['✂️ *Trecho enviado:* primeiros 10 segundos', ''] });

const buildTiktokCaption = (meta, fileSizeBytes, sourceLink) =>
  formatarMensagemDownloadCompacta(buildCaption(meta, { fileSizeBytes, sourceLink, header: '🎵 TikTok', title: 'PUBLICAÇÃO DO TIKTOK BAIXADA' }));

const buildAudioCaption  = (meta, fileSizeBytes, sourceLink) =>
  buildCaption(meta, { fileSizeBytes, sourceLink, title: 'ÁUDIO EXTRAÍDO', extraLines: ['🎚️ *Formato:* MP3', '🎧 *Qualidade:* 192 kbps'] });

const buildMp4Caption    = (meta, pending, fileSizeBytes) =>
  buildCaption(meta, {
    fileSizeBytes,
    sourceLink: meta?.webpage_url,
    header: '▶️ YouTube',
    title: 'VÍDEO DA MÚSICA PRONTO',
    fallbackTitulo: pending?.titulo || pending?.nome,
  });

const buildPinterestCaption = (meta, fileSizeBytes, sourceLink) =>
  buildCaption(meta, { fileSizeBytes, sourceLink, header: '📌 Pinterest', title: 'PIN BAIXADO' });

module.exports = {
  formatMeta,
  SIZE_LIMIT,
  formatarMensagemDownloadCompacta,
  formatarMensagemAudio,
  buildPlayMp4Caption,
  buildTiktokCaption,
  buildPinterestCaption,
};
