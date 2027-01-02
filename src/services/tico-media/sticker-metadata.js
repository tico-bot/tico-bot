'use strict';

const WebP = require('node-webpmux');
const { AsyncLocalStorage } = require('node:async_hooks');
const autoRenameContext = new AsyncLocalStorage();

function withAutoRenameMetadata(preference, callback) {
  return autoRenameContext.run(preference || null, callback);
}
function applyAutoRenameMetadata(options = {}) {
  const preference = autoRenameContext.getStore();
  if (!preference?.packName || Object.hasOwn(options, 'packName')) return options;
  return { ...options, packName: preference.packName, packPublisher: preference.packPublisher || '' };
}

const STICKER_PACK_ID = 'com.tico.whatsapp.stickers';
const STICKER_PACK_PHONE = '+55 61 98327-0461';
// O WhatsApp exibe o nome do pacote em branco/negrito e o publicador em cinza.
// O telefone fica junto do nome para receber a mesma cor; o publicador fica reservado ao crédito.
const STICKER_PACK_NAME = 'Tico Bot · ' + STICKER_PACK_PHONE;
const INSTALL_FLAG = Symbol.for('tico.stickerMetadata.installed');
const STICKER_METADATA_OPTIONS = Symbol.for('tico.stickerMetadata.options');
const MAX_STICKER_DESCRIPTION_LENGTH = 120;

function normalizeMetadataText(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function createStickerExif(options = {}) {
  const description = normalizeMetadataText(options.description, MAX_STICKER_DESCRIPTION_LENGTH);
  const creatorName = normalizeMetadataText(options.creatorName, 48);
  const customPackName = normalizeMetadataText(options.packName, MAX_STICKER_DESCRIPTION_LENGTH);
  const hasCustomPublisher = options.packPublisher !== undefined && options.packPublisher !== null;
  const customPublisher = hasCustomPublisher
    ? normalizeMetadataText(options.packPublisher, 48)
    : null;
  const publisherLines = [];

  if (description) publisherLines.push('Descrição: ' + description);
  if (creatorName) publisherLines.push('Feito por: ' + creatorName);

  const metadata = {
    'sticker-pack-id': STICKER_PACK_ID,
    'sticker-pack-name': customPackName || STICKER_PACK_NAME,
    'sticker-pack-publisher': hasCustomPublisher
      ? customPublisher
      : publisherLines.length > 0
        ? '\n' + publisherLines.join('\n')
        : '',
    emojis: [],
  };

  const jsonBuffer = Buffer.from(JSON.stringify(metadata), 'utf8');
  const exifHeader = Buffer.from([
    0x49, 0x49, 0x2A, 0x00,
    0x08, 0x00, 0x00, 0x00,
    0x01, 0x00,
    0x41, 0x57,
    0x07, 0x00,
    0x00, 0x00, 0x00, 0x00,
    0x16, 0x00, 0x00, 0x00,
  ]);

  const exif = Buffer.concat([exifHeader, jsonBuffer]);
  exif.writeUIntLE(jsonBuffer.length, 14, 4);
  return exif;
}

async function addTicoStickerMetadata(sticker, metadataOptions = {}) {
  const isBytes = Buffer.isBuffer(sticker) || sticker instanceof Uint8Array;
  if (!isBytes) return sticker;

  const input = Buffer.isBuffer(sticker) ? sticker : Buffer.from(sticker);
  if (
    input.length < 12 ||
    input.toString('ascii', 0, 4) !== 'RIFF' ||
    input.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    return sticker;
  }

  const image = new WebP.Image();
  await image.load(input);
  image.exif = createStickerExif(metadataOptions);

  const output = await image.save(null);
  if (!Buffer.isBuffer(output) || output.length < 100) {
    throw new Error('node-webpmux não gerou um WebP válido com os metadados do Tico.');
  }
  return output;
}

function createTicoStickerMessage(sticker, metadataOptions = {}) {
  metadataOptions = applyAutoRenameMetadata(metadataOptions);
  const isMessagePayload = sticker &&
    typeof sticker === 'object' &&
    !Buffer.isBuffer(sticker) &&
    !(sticker instanceof Uint8Array) &&
    Object.prototype.hasOwnProperty.call(sticker, 'sticker');
  const content = isMessagePayload ? { ...sticker } : { sticker };
  Object.defineProperty(content, STICKER_METADATA_OPTIONS, {
    configurable: false,
    enumerable: false,
    value: {
      description: normalizeMetadataText(metadataOptions.description, MAX_STICKER_DESCRIPTION_LENGTH),
      creatorName: normalizeMetadataText(metadataOptions.creatorName, 48),
      ...(Object.prototype.hasOwnProperty.call(metadataOptions, 'packName')
        ? { packName: normalizeMetadataText(metadataOptions.packName, MAX_STICKER_DESCRIPTION_LENGTH) }
        : {}),
      ...(Object.prototype.hasOwnProperty.call(metadataOptions, 'packPublisher')
        ? { packPublisher: normalizeMetadataText(metadataOptions.packPublisher, 48) }
        : {}),
    },
    writable: false,
  });
  return content;
}

function installTicoStickerMetadata(sock) {
  if (!sock || typeof sock.sendMessage !== 'function') {
    throw new TypeError('Socket inválido para instalar os metadados de figurinhas.');
  }
  if (sock[INSTALL_FLAG]) return false;

  const originalSendMessage = sock.sendMessage.bind(sock);
  sock.sendMessage = async function sendMessageWithTicoStickerMetadata(jid, content, options) {
    if (!content || !content.sticker) {
      return originalSendMessage(jid, content, options);
    }

    const metadataOptions = applyAutoRenameMetadata(content[STICKER_METADATA_OPTIONS] || {});
    const hasCustomMetadata = Object.keys(metadataOptions).length > 0;
    let preparedContent = hasCustomMetadata ? { ...content } : content;
    try {
      const sticker = await addTicoStickerMetadata(content.sticker, metadataOptions);
      if (sticker !== content.sticker) {
        preparedContent = { ...preparedContent, sticker };
      }
    } catch (error) {
      console.error('[StickerMetadata] Não foi possível inserir os metadados do Tico:', error.message);
    }

    return originalSendMessage(jid, preparedContent, options);
  };

  Object.defineProperty(sock, INSTALL_FLAG, {
    configurable: false,
    enumerable: false,
    value: true,
    writable: false,
  });
  return true;
}

module.exports = {
  STICKER_PACK_ID,
  STICKER_PACK_NAME,
  STICKER_PACK_PHONE,
  createStickerExif,
  createTicoStickerMessage,
  addTicoStickerMetadata,
  installTicoStickerMetadata,
  withAutoRenameMetadata,
};
