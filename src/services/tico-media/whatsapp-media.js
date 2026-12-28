'use strict';

const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { addAbortSignal } = require('node:stream');

const MAX_MEDIA_BYTES = 64 * 1024 * 1024;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;

class MediaInputError extends Error {}

function limitConcurrent(maximum) {
  let running = 0;
  return async operation => {
    if (running >= maximum) throw new MediaInputError('Há conversões em andamento. Tente novamente em instantes.');
    running++;
    try { return await operation(); }
    finally { running--; }
  };
}

const withDownload = limitConcurrent(3);
const withVideoConversion = limitConcurrent(2);

async function downloadWhatsappMedia(message, {
  context, media, maxBytes = MAX_MEDIA_BYTES, download = downloadMediaMessage,
  signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
} = {}) {
  return withDownload(async () => {
    const tooLarge = () => new MediaInputError('Arquivo acima do limite de ' + maxBytes / 1024 / 1024 + ' MB.');
    if (Number(media?.fileLength) > maxBytes) throw tooLarge();
    try {
      signal.throwIfAborted();
      // The same signal reaches the Baileys HTTP client and the decrypted stream.
      const result = await download(message, 'stream', { options: { signal } }, context);
      const chunks = [];
      let bytes = 0;
      const stream = Buffer.isBuffer(result) ? [result] : addAbortSignal(signal, result);
      for await (const chunk of stream) {
        bytes += chunk.length;
        if (bytes > maxBytes) throw tooLarge();
        chunks.push(chunk);
      }
      if (!bytes) throw new MediaInputError('Mídia vazia ou indisponível. Tente reenviar.');
      return Buffer.concat(chunks, bytes);
    } catch (error) {
      if (signal.aborted) throw new MediaInputError('Tempo limite ao baixar a mídia. Tente reenviar.');
      throw error;
    }
  });
}

module.exports = { downloadWhatsappMedia, MediaInputError, withVideoConversion, MAX_MEDIA_BYTES, MAX_IMAGE_BYTES };
