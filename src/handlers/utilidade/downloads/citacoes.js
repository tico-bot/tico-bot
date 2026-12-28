'use strict';

const fs = require('fs');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { getCachedSoundStickerForQuote } = require('../../../services/tico-media/sound-sticker');
const { unwrapMessageContent } = require('../../../utils/messaging/message-content');

const { getLogger, log } = require('./log');
const { getFfmpegPath, ffmpeg } = require('./binarios');
const { SIZE_LIMIT, formatarMensagemAudio } = require('./legendas');
const { tmpPath, safeDel } = require('./temporarios');

// ──────────────────────────────────────────────────────────────────────────────

// Extrai o áudio de um vídeo citado no comando /audio.
function unwrapQuotedMessage(message) {
  // Reutiliza a normalização central do Baileys, incluindo audioStickerMessage.
  return unwrapMessageContent(message);
}

function getQuotedStickerContext(msg, jid) {
  const content = unwrapQuotedMessage(msg?.message);
  const contextInfo =
    content?.extendedTextMessage?.contextInfo ||
    content?.imageMessage?.contextInfo ||
    content?.videoMessage?.contextInfo ||
    content?.audioMessage?.contextInfo ||
    content?.documentMessage?.contextInfo ||
    content?.stickerMessage?.contextInfo;
  const quotedMessage = contextInfo?.quotedMessage;
  if (!quotedMessage) return null;

  const quotedContent = unwrapQuotedMessage(quotedMessage);
  const stickerMessage = quotedContent?.stickerMessage;
  if (!stickerMessage) return null;

  const stanzaId = contextInfo.stanzaId;
  // O WhatsApp pode retirar AudioMessage da cópia citada. Recupera a referência
  // original guardada quando o Tico enviou a figurinha sonora.
  const cachedSoundSticker = stanzaId
    ? getCachedSoundStickerForQuote(jid, contextInfo)
    : null;
  const key = cachedSoundSticker?.key || (stanzaId ? {
    remoteJid: msg?.key?.remoteJid || jid,
    id: stanzaId,
    fromMe: Boolean(contextInfo.fromMe),
    ...(contextInfo.participant ? { participant: contextInfo.participant } : {}),
  } : null);

  return {
    key,
    message: quotedContent,
    audioMessage: stickerMessage.audioMessage || cachedSoundSticker?.audioMessage || null,
  };
}

function getQuotedVideoContext(msg, jid) {
  const content = unwrapQuotedMessage(msg?.message);
  const contextInfo =
    content?.extendedTextMessage?.contextInfo ||
    content?.imageMessage?.contextInfo ||
    content?.videoMessage?.contextInfo ||
    content?.documentMessage?.contextInfo;
  const quotedMessage = contextInfo?.quotedMessage;
  if (!quotedMessage) return null;

  const quotedContent = unwrapQuotedMessage(quotedMessage);
  const isVideo = Boolean(
    quotedContent?.videoMessage ||
    String(quotedContent?.documentMessage?.mimetype || '').toLowerCase().startsWith('video/')
  );
  if (!isVideo) return null;

  const stanzaId = contextInfo.stanzaId;
  const key = stanzaId ? {
    remoteJid: msg?.key?.remoteJid || jid,
    id: stanzaId,
    fromMe: Boolean(contextInfo.fromMe),
    ...(contextInfo.participant ? { participant: contextInfo.participant } : {}),
  } : null;

  return { key, message: quotedContent };
}

async function handleQuotedStickerAudio(sock, msg, jid, quotedSticker, comandoAudio = '/audio') {
  const formatarMensagemDownloadCompacta = formatarMensagemAudio;
  const { randomUUID } = require('crypto');
  const id = randomUUID();
  const inputPath = tmpPath(id, '_quoted_sticker_audio.bin');
  const outputPath = tmpPath(id, '_quoted_sticker_audio.mp3');

  if (!quotedSticker.audioMessage) {
    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('⚠️ *ESTA FIGURINHA NÃO TEM ÁUDIO*\nResponda a uma figurinha sonora para extrair a faixa com ' + comandoAudio + '.'),
    }, { quoted: msg });
    return;
  }

  if (!quotedSticker.key) {
    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI IDENTIFICAR A FIGURINHA*\nResponda à figurinha novamente com ' + comandoAudio + '.'),
    }, { quoted: msg });
    return;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } }).catch(() => {});

  try {
    const downloaded = await downloadMediaMessage(
      {
        key: quotedSticker.key,
        message: { audioMessage: quotedSticker.audioMessage },
      },
      'buffer',
      {},
      { logger: getLogger(), reuploadRequest: sock.updateMediaMessage }
    );
    const sourceAudio = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded || []);

    if (!sourceAudio.length) {
      throw new Error('O áudio incorporado na figurinha está vazio ou indisponível.');
    }
    if (sourceAudio.length > SIZE_LIMIT) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('⚠️ *ÁUDIO ACIMA DO LIMITE*\nO arquivo incorporado ultrapassa os 64 MB aceitos pelo WhatsApp.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }

    fs.writeFileSync(inputPath, sourceAudio, { flag: 'wx', mode: 0o600 });
    const converted = await ffmpeg(getFfmpegPath(), [
      '-y',
      '-i', inputPath,
      '-map', '0:a:0',
      '-vn',
      '-c:a', 'libmp3lame',
      '-b:a', '192k',
      '-ar', '44100',
      '-ac', '2',
      outputPath,
    ], 180000);

    if (!converted || !fs.existsSync(outputPath)) {
      throw new Error('O FFmpeg não conseguiu converter o áudio incorporado.');
    }

    const audioBuffer = fs.readFileSync(outputPath);
    if (!audioBuffer.length) throw new Error('O áudio convertido ficou vazio.');
    if (audioBuffer.length > SIZE_LIMIT) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('⚠️ *ÁUDIO ACIMA DO LIMITE*\nO arquivo extraído ultrapassa os 64 MB aceitos pelo WhatsApp.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }

    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('🎧 *ÁUDIO EXTRAÍDO*\nFormato: MP3 • 192 kbps'),
    }, { quoted: msg });
    await sock.sendMessage(jid, {
      audio: audioBuffer,
      mimetype: 'audio/mpeg',
      ptt: false,
    }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } }).catch(() => {});
    log.info('✅ Áudio extraído de figurinha sonora e enviado em MP3.');
  } catch (error) {
    log.error('[audio] Falha ao extrair áudio de figurinha sonora:', error.message);
    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI EXTRAIR O ÁUDIO*\nA figurinha pode ter expirado, estar danificada ou não permitir a extração.'),
    }, { quoted: msg }).catch(() => {});
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
  } finally {
    safeDel(inputPath, outputPath);
  }
}

async function handleQuotedVideoAudio(sock, msg, jid, quotedVideo, comandoAudio = '/audio') {
  const formatarMensagemDownloadCompacta = formatarMensagemAudio;
  if (!quotedVideo.key) {
    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI IDENTIFICAR O VÍDEO*\nResponda ao vídeo novamente com ' + comandoAudio + ' e tente outra vez.'),
    }, { quoted: msg });
    return;
  }

  const { randomUUID } = require('crypto');
  const id = randomUUID();
  const inputPath = tmpPath(id, '_quoted_video.bin');
  const outputPath = tmpPath(id, '_quoted_audio.mp3');

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } }).catch(() => {});

  try {
    const downloaded = await downloadMediaMessage(
      { key: quotedVideo.key, message: quotedVideo.message },
      'buffer',
      {},
      { logger: getLogger(), reuploadRequest: sock.updateMediaMessage }
    );
    const videoBuffer = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded || []);

    if (!videoBuffer.length) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('❌ *VÍDEO INDISPONÍVEL*\nO arquivo citado veio vazio. Envie o vídeo novamente e tente outra vez.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }
    if (videoBuffer.length > SIZE_LIMIT) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('⚠️ *VÍDEO ACIMA DO LIMITE*\nO arquivo ultrapassa os 64 MB aceitos para extração de áudio.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }

    fs.writeFileSync(inputPath, videoBuffer, { flag: 'wx', mode: 0o600 });
    const converted = await ffmpeg(getFfmpegPath(), [
      '-y',
      '-i', inputPath,
      '-map', '0:a:0',
      '-vn',
      '-c:a', 'libmp3lame',
      '-b:a', '192k',
      '-ar', '44100',
      '-ac', '2',
      outputPath,
    ], 180000);

    if (!converted || !fs.existsSync(outputPath)) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('⚠️ *NÃO ENCONTREI UMA FAIXA DE ÁUDIO*\nVerifique se o vídeo possui som e tente novamente.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }

    const audioBuffer = fs.readFileSync(outputPath);
    if (!audioBuffer.length) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('❌ *ÁUDIO VAZIO*\nA conversão não gerou uma faixa utilizável. Envie o vídeo novamente.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }
    if (audioBuffer.length > SIZE_LIMIT) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('⚠️ *ÁUDIO ACIMA DO LIMITE*\nO arquivo extraído ultrapassa os 64 MB aceitos pelo WhatsApp.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }

    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('🎧 *ÁUDIO EXTRAÍDO*\nFormato: MP3 • 192 kbps'),
    }, { quoted: msg });
    await sock.sendMessage(jid, {
      audio: audioBuffer,
      mimetype: 'audio/mpeg',
      ptt: false,
    }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } }).catch(() => {});
    log.info('✅ Áudio extraído de vídeo citado e enviado.');
  } catch (error) {
    log.error('[audio] Falha ao extrair áudio do vídeo citado:', error.message);
    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI EXTRAIR O ÁUDIO*\nO vídeo pode ter expirado, estar danificado ou não conter som.'),
    }, { quoted: msg }).catch(() => {});
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
  } finally {
    safeDel(inputPath, outputPath);
  }
}

module.exports = {
  getQuotedStickerContext,
  getQuotedVideoContext,
  handleQuotedStickerAudio,
  handleQuotedVideoAudio,
};
