'use strict';

const MESSAGE_WRAPPERS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  // Outros envelopes de conteúdo previstos pelo Baileys.
  'documentWithCaptionMessage',
  'editedMessage',
  'associatedChildMessage',
  // WhatsApp sound stickers arrive inside this FutureProof envelope.
  'audioStickerMessage',
  'pollCreationOptionImageMessage',
  'groupStatusMessage',
  'groupStatusMessageV2',
  'deviceSentMessage',
];

/**
 * Reúne a cadeia de envelopes sem perder marcadores do tipo de mensagem.
 * Isso permite reconhecer, por exemplo, um Status de grupo mesmo depois
 * de desembrulhar o conteúdo de imagem/vídeo que acompanha o Status.
 */
function getMessageContentLayers(message) {
  const layers = [];
  let current = message;

  for (let depth = 0; depth < 10 && current && typeof current === 'object'; depth += 1) {
    layers.push(current);
    let nested = null;
    for (const field of MESSAGE_WRAPPERS) {
      if (current[field]?.message) {
        nested = current[field].message;
        break;
      }
    }
    if (!nested || nested === current) break;
    current = nested;
  }

  return layers;
}

/** Normaliza os envelopes de conteúdo suportados pelo Baileys. */
function unwrapMessageContent(message) {
  const layers = getMessageContentLayers(message);
  return layers.length ? layers[layers.length - 1] : message;
}

const MESSAGE_TYPE_CATEGORIES = Object.freeze({
  imageMessage: 'image',
  videoMessage: 'video',
  audioMessage: 'audio',
  documentMessage: 'document',
  stickerMessage: 'sticker',
  audioStickerMessage: 'sticker',
  contactMessage: 'contact',
  contactsArrayMessage: 'contact',
  locationMessage: 'location',
  liveLocationMessage: 'location',
  productMessage: 'catalog',
  productListMessage: 'catalog',
  orderMessage: 'catalog',
  catalogMessage: 'catalog',
  groupStatusMessage: 'status',
  groupStatusMessageV2: 'status',
  groupStatusMentionMessage: 'status',
});

/** Classifica todos os tipos relevantes presentes na cadeia de envelopes. */
function classifyMessageTypes(message) {
  const categories = new Set();
  for (const layer of getMessageContentLayers(message)) {
    for (const type of Object.keys(layer)) {
      const category = MESSAGE_TYPE_CATEGORIES[type];
      if (category) categories.add(category);
    }
  }
  return categories;
}

const NON_USER_MESSAGE_TYPES = new Set([
  'protocolMessage',
  'senderKeyDistributionMessage',
  'messageContextInfo',
  'keepInChatMessage',
  'pinInChatMessage',
  'callLogMessage',
  'notificationMessage',
  'ciphertextMessage',
  'encReactionMessage',
]);

/** Identifica conteúdo enviado pelo usuário, excluindo eventos internos do protocolo. */
function isCountableMessageContent(content) {
  if (!content || typeof content !== 'object') return false;

  return Object.entries(content).some(([type, value]) => {
    if (value == null || NON_USER_MESSAGE_TYPES.has(type)) return false;
    if (type === 'conversation') return typeof value === 'string' && value.trim().length > 0;
    return type.endsWith('Message');
  });
}

module.exports = { getMessageContentLayers, unwrapMessageContent, classifyMessageTypes, isCountableMessageContent };
