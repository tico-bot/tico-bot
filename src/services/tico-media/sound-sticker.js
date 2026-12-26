'use strict';

const { unwrapMessageContent } = require('../../utils/messaging/message-content');
const {
  cacheSoundStickerMessage,
  getCachedSoundSticker,
} = require('./sound-sticker-cache');

const DEFAULT_LOGGER = { level: 'silent' };

function detectSoundAudioFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return null;

  if (
    buffer.toString('ascii', 0, 4) === 'OggS' &&
    buffer.subarray(0, 512).includes('OpusHead')
  ) {
    return 'audio/ogg; codecs=opus';
  }

  if (buffer.toString('ascii', 4, 8) === 'ftyp') {
    return 'audio/mp4';
  }

  return null;
}

function buildQuotedMessage(jid, contextInfo, quoted) {
  return {
    key: {
      remoteJid: contextInfo.remoteJid || jid,
      id: contextInfo.stanzaId,
      fromMe: Boolean(contextInfo.fromMe),
      ...(contextInfo.participant ? { participant: contextInfo.participant } : {}),
    },
    message: quoted,
  };
}

function getCachedSoundStickerForQuote(jid, contextInfo) {
  if (!contextInfo?.stanzaId) return null;
  return getCachedSoundSticker(contextInfo.remoteJid || jid, contextInfo.stanzaId);
}

/**
 * Sends a sticker and restores its original sound when WhatsApp stripped
 * the AudioMessage from the quoted message.
 *
 * The sticker metadata stays owned by the caller. This service handles only
 * sound recovery, audio validation, the native Baileys payload and its result.
 */
async function sendStickerWithSound({
  sock,
  jid,
  contextInfo,
  quotedContent,
  stickerPayload,
  downloader,
  cachedSoundSticker,
  logger = DEFAULT_LOGGER,
  commandLabel = 'sticker command',
}) {
  if (!sock || typeof sock.sendMessage !== 'function') {
    throw new TypeError('A valid WhatsApp socket is required.');
  }
  if (!stickerPayload || typeof stickerPayload !== 'object') {
    throw new TypeError('A sticker message payload is required.');
  }

  const cached = cachedSoundSticker === undefined
    ? getCachedSoundStickerForQuote(jid, contextInfo)
    : cachedSoundSticker;
  const quotedAudio = quotedContent?.stickerMessage?.audioMessage || null;
  const audioMessage = cached?.audioMessage || quotedAudio;

  if (!audioMessage) {
    console.warn(
      '[SoundSticker] ' + commandLabel +
      ' has no recoverable audio: the quoted message omitted the sound ' +
      'and no cached original was found.'
    );

    return {
      sentSticker: await sock.sendMessage(jid, stickerPayload),
      hasSound: false,
      source: null,
    };
  }

  if (typeof downloader !== 'function') {
    throw new TypeError('A media downloader is required to restore sticker audio.');
  }
  const source = cached ? 'cache' : 'quoted message';
  const audioQuotedMsg = cached
    ? { key: cached.key, message: { audioMessage } }
    : buildQuotedMessage(jid, contextInfo, { audioMessage });

  const downloadedAudio = await downloader(
    audioQuotedMsg,
    'buffer',
    {},
    { logger, reuploadRequest: sock.updateMediaMessage },
  );
  const audioBuffer = Buffer.isBuffer(downloadedAudio)
    ? downloadedAudio
    : Buffer.from(downloadedAudio || []);

  if (audioBuffer.length < 100) {
    throw new Error('The sound embedded in this sticker is empty or invalid.');
  }

  // Baileys 7.2.2 creates the native audioStickerMessage envelope from sound.
  const detectedAudioMime = detectSoundAudioFormat(audioBuffer);
  if (!detectedAudioMime) {
    throw new Error(
      'Recovered audio is not a WhatsApp-supported Ogg/Opus or MP4/M4A file.'
    );
  }

  console.log(
    '[SoundSticker] ' + commandLabel + ' audio recovered: ' +
    'source=' + source +
    ' format=' + detectedAudioMime +
    ' bytes=' + audioBuffer.length +
    ' duration=' + (audioMessage.seconds || 'unknown') + 's'
  );

  stickerPayload.sound = audioBuffer;
  stickerPayload.isAnimated = true;
  stickerPayload.width = 512;
  stickerPayload.height = 512;

  const sentSticker = await sock.sendMessage(jid, stickerPayload);
  let sentAudioMessage = null;
  let envelopeVerified = false;

  // Baileys normally returns the generated message. Lightweight socket adapters
  // and tests may omit it, so verify/cache only when that envelope is available.
  if (sentSticker?.message) {
    try {
      const sentContent = unwrapMessageContent(sentSticker.message);
      sentAudioMessage = sentContent?.stickerMessage?.audioMessage || null;

      if (!sentAudioMessage) {
        throw new Error('Baileys returned the sticker without AudioMessage in the final envelope.');
      }
      if (!sentAudioMessage.streamingSidecar?.length) {
        throw new Error('Baileys returned the sound sticker without streamingSidecar.');
      }

      console.log(
        '[SoundSticker] ' + commandLabel + ' sound envelope verified: ' +
        'format=' + (sentAudioMessage.mimetype || 'unknown') +
        ' duration=' + (sentAudioMessage.seconds || 'unknown') + 's' +
        ' bytes=' + (sentAudioMessage.fileLength || 'unknown') +
        ' sidecar=' + sentAudioMessage.streamingSidecar.length + ' bytes'
      );

      cacheSoundStickerMessage(sentSticker);
      envelopeVerified = true;
    } catch (error) {
      // A falha de inspecção/cache acontece depois do envio. Não a propague:
      // isso faria o handler afirmar que a figurinha não foi enviada.
      console.warn(
        '[SoundSticker] ' + commandLabel +
        ' sticker was sent, but its audio envelope could not be verified: ' +
        (error?.message || error)
      );
    }
  }

  return {
    sentSticker,
    hasSound: true,
    envelopeVerified,
    source,
    audioMessage: sentAudioMessage,
  };
}

module.exports = {
  buildQuotedMessage,
  detectSoundAudioFormat,
  getCachedSoundStickerForQuote,
  sendStickerWithSound,
};
