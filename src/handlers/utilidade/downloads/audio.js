'use strict';

const fs = require('fs');

const { log } = require('./log');
const { aceitarLinkDownload } = require('./rede');
const { getFfmpegPath, getYtDlpArgs, getYtDlpPath, ytDlp, ffmpeg } = require('./binarios');
const { createTikTokCookieContext } = require('./cookies');
const { fetchMeta } = require('./metadados');
const { SIZE_LIMIT, formatarMensagemAudio } = require('./legendas');
const { isTikTokPhotoUrl, downloadTikTokPhotoAudio } = require('./tiktok');
const {
  getQuotedStickerContext,
  getQuotedVideoContext,
  handleQuotedStickerAudio,
  handleQuotedVideoAudio,
} = require('./citacoes');
const { tmpPath, safeDel } = require('./temporarios');

// !audio
async function handleAudioDownload(sock, msg, jid, caption) {
  const formatarMensagemDownloadCompacta = formatarMensagemAudio;
  const comandoAudio = String(caption || '').trim().split(/\s+/)[0] || '/audio';
  const quotedSticker = getQuotedStickerContext(msg, jid);
  if (quotedSticker) {
    await handleQuotedStickerAudio(sock, msg, jid, quotedSticker, comandoAudio);
    return;
  }

  const quotedVideo = getQuotedVideoContext(msg, jid);
  if (quotedVideo) {
    await handleQuotedVideoAudio(sock, msg, jid, quotedVideo, comandoAudio);
    return;
  }

  let link = caption.replace(/^[!.,\/]*audio\s*/i, '').trim();
  if (!link || !link.startsWith('http')) {
    return sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('⚠️ *COMO USAR O ÁUDIO*\nEnvie um link de vídeo ou responda a um vídeo ou figurinha sonora com ' + comandoAudio + '.\nEx.: *' + comandoAudio + ' https://youtu.be/xxx*'),
    }, { quoted: msg });
  }
  link = await aceitarLinkDownload(sock, msg, jid, link, { formatoAudioCompacto: true });
  if (!link) return;

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  const { randomUUID } = require('crypto');
  const id = randomUUID();

  if (isTikTokPhotoUrl(link)) {
    const ffmpegBin = getFfmpegPath();
    const cookieContext = createTikTokCookieContext(id);
    let outputDir = null;
    const outPath = tmpPath(id, '_tiktok_photo_audio.mp3');

    try {
      const downloaded = await downloadTikTokPhotoAudio(link, id, cookieContext.cookieFilePath);
      outputDir = downloaded.outputDir;

      const converted = await ffmpeg(ffmpegBin, [
        '-y', '-i', downloaded.file,
        '-map', '0:a:0',
        '-vn',
        '-c:a', 'libmp3lame',
        '-b:a', '192k',
        '-ar', '44100',
        '-ac', '2',
        outPath,
      ], 180000);

      if (!converted || !fs.existsSync(outPath)) {
        throw new Error('O FFmpeg não conseguiu converter a faixa de áudio.');
      }

      const audioBuffer = fs.readFileSync(outPath);
      if (!audioBuffer.length || audioBuffer.length > SIZE_LIMIT) {
        throw new Error('O áudio convertido está vazio ou excede o limite de 64 MB.');
      }

      const username = (() => {
        try { const parts = new URL(link).pathname.split('/'); return parts[1]?.startsWith('@') ? parts[1].slice(1) : null; }
        catch { return null; }
      })();
      let infoCaption = '🎧 *ÁUDIO EXTRAÍDO*\n\n📍 *Plataforma:* TikTok\n';
      infoCaption += '🎵 *Áudio:* Faixa da publicação de fotos\n';
      if (username) infoCaption += '👤 *Criador:* @' + username + '\n';
      infoCaption += '🎚️ *Qualidade:* MP3 192kbps\n';
      infoCaption += '💾 *Tamanho:* ' + (audioBuffer.length / 1024 / 1024).toFixed(1) + ' MB\n\n';
      infoCaption += '🔗 ' + link;

      await sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta(infoCaption) }, { quoted: msg });
      await sock.sendMessage(jid, { audio: audioBuffer, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
      log.info('✅ Áudio extraído de publicação de fotos do TikTok e enviado!');
    } catch (error) {
      log.warn('[audio] Falha ao extrair áudio de publicação de fotos do TikTok:', error.message);
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI EXTRAIR O ÁUDIO*\nConfira se a publicação do TikTok possui som e continua disponível.'),
      }, { quoted: msg }).catch(() => {});
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
    } finally {
      cookieContext.cleanup();
      safeDel(outPath);
      if (outputDir) fs.rmSync(outputDir, { recursive: true, force: true });
    }
    return;
  }

  const ytdlp = await getYtDlpPath();
  const ffmpegBin = getFfmpegPath();
  const rawTemplate = tmpPath(id, '_raw.%(ext)s');
  const outPath = tmpPath(id, '_out.mp3');

  // Metadados em background
  const metaPromise = fetchMeta(ytdlp, link, [], { groupId: jid });

  const dlArgs = [...getYtDlpArgs(), '--no-playlist', '-x', '--audio-format', 'best', '--audio-quality', '0', '--max-filesize', '100m', '-o', rawTemplate, link];
  const { ok: dlOk } = await ytDlp(ytdlp, dlArgs, 90000, { groupId: jid });
  if (!dlOk) return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta('❌ *ÁUDIO NÃO DISPONÍVEL*\nNão consegui extrair o som desse link. Confira se a publicação continua ativa.') }, { quoted: msg });

  const base = rawTemplate.replace('.%(ext)s', '');
  const rawPath = ['.mp3','.m4a','.opus','.ogg','.webm','.aac','.flac','.wav'].map(e => base + e).find(p => fs.existsSync(p)) || null;
  if (!rawPath) return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta('❌ *ARQUIVO DE ÁUDIO NÃO LOCALIZADO*\nA plataforma não entregou a faixa esperada.') }, { quoted: msg });

  const encOk = await ffmpeg(ffmpegBin, [
    '-y', '-i', rawPath,
    '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-ar', '44100', '-ac', '2', outPath
  ]);
  safeDel(rawPath);

  if (!encOk || !fs.existsSync(outPath)) return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI PREPARAR O ÁUDIO*\nO download foi concluído, mas a conversão para MP3 falhou.') }, { quoted: msg });

  const audioBuffer = fs.readFileSync(outPath);
  safeDel(outPath);

  if (audioBuffer.length > SIZE_LIMIT) return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta('⚠️ *ÁUDIO ACIMA DO LIMITE*\nO arquivo ultrapassa os 64 MB aceitos pelo WhatsApp.') }, { quoted: msg });

  const meta = await metaPromise;

  const buildAudioCaption = (meta, fileSizeBytes, sourceLink) => {
    const titulo     = meta?.title || null;
    const autor      = meta?.uploader || meta?.channel || meta?.artist || meta?.creator || null;
    const album      = meta?.album || null;
    const durSec     = meta?.duration || 0;
    const durStr     = durSec ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : null;
    const views      = meta?.view_count    ? Number(meta.view_count).toLocaleString('pt-BR')    : null;
    const likes      = meta?.like_count    ? Number(meta.like_count).toLocaleString('pt-BR')    : null;
    const fileSize   = fileSizeBytes       ? `${(fileSizeBytes / 1024 / 1024).toFixed(1)} MB`  : null;
    const tags       = meta?.tags?.length  ? meta.tags.slice(0, 5).map(t => `#${t}`).join(' ') : null;
    const uploadDate = meta?.upload_date
      ? `${meta.upload_date.slice(6,8)}/${meta.upload_date.slice(4,6)}/${meta.upload_date.slice(0,4)}`
      : null;

    const platform =
      /youtube\.com|youtu\.be/i.test(sourceLink) ? '▶️ YouTube'   :
      /soundcloud/i.test(sourceLink)             ? '🔊 SoundCloud' :
      /spotify/i.test(sourceLink)                ? '🎧 Spotify'    :
      /tiktok/i.test(sourceLink)                 ? '🎵 TikTok'     :
      /instagram/i.test(sourceLink)              ? '📸 Instagram'   :
      /twitter\.com|x\.com/i.test(sourceLink)    ? '🐦 Twitter/X'  :
      '🌐 Web';

    let txt = `🎧 *ÁUDIO EXTRAÍDO*\n\n📍 *Plataforma:* ${platform}\n`;
    if (titulo)     txt += `🎵 *Título:* ${titulo}\n`;
    if (autor)      txt += `👤 *Artista/Canal:* ${autor}\n`;
    if (album)      txt += `💿 *Álbum:* ${album}\n`;
    if (durStr)     txt += `⏱️ *Duração:* ${durStr}\n`;
    if (uploadDate) txt += `📅 *Postado em:* ${uploadDate}\n`;
    txt += `🎚️ *Qualidade:* MP3 192kbps\n`;
    if (fileSize)   txt += `💾 *Tamanho:* ${fileSize}\n`;
    if (views || likes) txt += `\n`;
    if (views)      txt += `👁️ *Views:* ${views}\n`;
    if (likes)      txt += `❤️ *Curtidas:* ${likes}\n`;
    if (tags)       txt += `\n🏷️ *Tags:* ${tags}\n`;
    txt += `\n🔗 ${sourceLink}`;
    return formatarMensagemDownloadCompacta(txt);
  };

  const infoCaption = buildAudioCaption(meta, audioBuffer.length, link);
  await sock.sendMessage(jid, { text: infoCaption }, { quoted: msg });
  await sock.sendMessage(jid, { audio: audioBuffer, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
  await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
  log.info('✅ Áudio MP3 enviado!');
}

module.exports = { handleAudioDownload };
