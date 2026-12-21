'use strict';

const MESSAGE_WRAPPERS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'editedMessage',
  'associatedChildMessage',
  'pollCreationOptionImageMessage',
  'groupStatusMessage',
  'groupStatusMessageV2',
  'deviceSentMessage',
  'audioStickerMessage',
  'lottieStickerMessage',
  'spoilerMessage',
  'botInvokeMessage',
  'groupMentionedMessage',
  'botForwardedMessage',
  'eventCoverImage',
  'statusMentionMessage',
  'groupStatusMentionMessage',
  'questionMessage',
  'questionReplyMessage',
  'newsletterAdminProfileMessage',
];

function obterMensagemRaiz(message) {
  if (message && typeof message === 'object' &&
      message.message && typeof message.message === 'object') {
    return message.message;
  }
  return message;
}

/**
 * Reúne a cadeia de envelopes reais do Baileys sem perder os marcadores
 * que identificam o tipo original de mensagem.
 */
function getMessageContentLayers(message) {
  const layers = [];
  let current = obterMensagemRaiz(message);

  for (let depth = 0; depth < 16 && current && typeof current === 'object'; depth += 1) {
    layers.push(current);
    let nested = null;

    for (const field of MESSAGE_WRAPPERS) {
      if (current[field]?.message && typeof current[field].message === 'object') {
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
  return layers.length ? layers[layers.length - 1] : obterMensagemRaiz(message);
}

/** Identifica reacções, inclusive quando chegam dentro de envelopes/wrappers. */
function isReactionMessageContent(message) {
  return getMessageContentLayers(message).some(layer =>
    layer?.reactionMessage != null || layer?.encReactionMessage != null
  );
}

const MESSAGE_TYPE_CATEGORIES = Object.freeze({
  imageMessage: 'image',
  instantImageMessage: 'image',
  videoMessage: 'video',
  instantVideoMessage: 'video',
  ptvMessage: 'video',
  audioMessage: 'audio',
  musicMessage: 'audio',
  documentMessage: 'document',
  stickerMessage: 'sticker',
  audioStickerMessage: 'sticker',
  lottieStickerMessage: 'sticker',
  stickerPackMessage: 'sticker',
  audioStickerPackMessage: 'sticker',
  contactMessage: 'contact',
  contactsArrayMessage: 'contact',
  locationMessage: 'location',
  liveLocationMessage: 'location',
  productMessage: 'catalog',
  productListMessage: 'catalog',
  catalogMessage: 'catalog',
  orderMessage: 'catalog',
  groupStatusMessage: 'status',
  groupStatusMessageV2: 'status',
  interactiveMessage: 'interaction',
  buttonsResponseMessage: 'interaction',
  listResponseMessage: 'interaction',
  templateButtonReplyMessage: 'interaction',
  interactiveResponseMessage: 'interaction',
  pollCreationMessage: 'interaction',
  pollUpdateMessage: 'interaction',
  reactionMessage: 'interaction',
  eventMessage: 'interaction',
});

const EXTENSION_CATEGORIES = Object.freeze({
  '.jpg': 'image', '.jpeg': 'image', '.jfif': 'image', '.png': 'image', '.gif': 'image',
  '.webp': 'image', '.bmp': 'image', '.tif': 'image', '.tiff': 'image',
  '.heic': 'image', '.heif': 'image', '.avif': 'image', '.svg': 'image',
  '.mp4': 'video', '.m4v': 'video', '.mov': 'video', '.mkv': 'video',
  '.webm': 'video', '.avi': 'video', '.3gp': 'video', '.mpeg': 'video',
  '.mpg': 'video', '.flv': 'video', '.wmv': 'video', '.mts': 'video', '.ts': 'video',
  '.mp3': 'audio', '.m4a': 'audio', '.aac': 'audio', '.ogg': 'audio',
  '.opus': 'audio', '.wav': 'audio', '.flac': 'audio', '.amr': 'audio',
  '.wma': 'audio', '.aiff': 'audio', '.oga': 'audio', '.3ga': 'audio',
});

/** Classifica anexos enviados como documento pelo MIME ou pela extensão do arquivo. */
function addDocumentMediaCategories(documentMessage, categories) {
  if (!documentMessage || typeof documentMessage !== 'object') return;
  const mime = String(documentMessage.mimetype || documentMessage.mimeType || '')
    .split(';')[0].trim().toLowerCase();

  if (mime.startsWith('image/')) categories.add('image');
  else if (mime.startsWith('video/')) categories.add('video');
  else if (mime.startsWith('audio/')) categories.add('audio');
  if (mime.includes('vcard')) categories.add('contact');

  const fileName = String(documentMessage.fileName || documentMessage.filename || '').toLowerCase();
  const extension = fileName.match(/\.[a-z0-9]{2,8}$/)?.[0];
  const byExtension = extension ? EXTENSION_CATEGORIES[extension] : null;
  if (byExtension) categories.add(byExtension);
  if (/\.(?:vcf|vcard)$/i.test(fileName)) categories.add('contact');
}

function addInteractiveMediaCategories(interactiveMessage, categories) {
  if (!interactiveMessage || typeof interactiveMessage !== 'object') return;

  if (interactiveMessage.shopStorefrontMessage || interactiveMessage.collectionMessage) {
    categories.add('catalog');
  }

  const inspectHeader = header => {
    if (!header || typeof header !== 'object') return;
    if (header.imageMessage) categories.add('image');
    if (header.videoMessage) categories.add('video');
    if (header.audioMessage) categories.add('audio');
    if (header.documentMessage) {
      categories.add('document');
      addDocumentMediaCategories(header.documentMessage, categories);
    }
    if (header.locationMessage) categories.add('location');
    if (header.productMessage) categories.add('catalog');
  };

  inspectHeader(interactiveMessage.header);
  const cards = interactiveMessage.carouselMessage?.cards;
  if (Array.isArray(cards)) {
    for (const card of cards) {
      inspectHeader(card?.header);
      if (card?.productMessage || card?.product) categories.add('catalog');
    }
  }
}

/**
 * Classifica os tipos relevantes em todas as camadas de conteúdo.
 * Também aceita o WAMessage completo para consultar marcadores estruturais.
 */
function classifyMessageTypes(message) {
  const categories = new Set();

  for (const layer of getMessageContentLayers(message)) {
    for (const [type, value] of Object.entries(layer)) {
      if (value == null) continue;
      const category = MESSAGE_TYPE_CATEGORIES[type];
      if (category) categories.add(category);
    }

    if (layer.documentMessage) {
      categories.add('document');
      addDocumentMediaCategories(layer.documentMessage, categories);
    }

    if (layer.interactiveMessage) {
      addInteractiveMediaCategories(layer.interactiveMessage, categories);
    }

    // Eventos podem carregar uma localização além dos dados do evento.
    if (layer.eventMessage?.location) categories.add('location');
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
  'callLogMesssage',
  'notificationMessage',
  'ciphertextMessage',
  'encReactionMessage',
  'statusMentionMessage',
  'groupStatusMentionMessage',
  'questionMessage',
  'questionReplyMessage',
  'newsletterAdminProfileMessage',
  'statusNotificationMessage',
]);

/**
 * Reduz o conteúdo recebido a uma categoria exclusiva de atividade.
 * Comandos são tratados pelo roteador antes desta classificação.
 */
function classificarCategoriaAtividade(message) {
  const categorias = classifyMessageTypes(message);
  const prioridades = [
    ['sticker', 'stickers'],
    ['image', 'images'],
    ['video', 'videos'],
    ['audio', 'audios'],
    ['document', 'documents'],
    ['interaction', 'interactions'],
  ];

  for (const [origem, destino] of prioridades) {
    if (categorias.has(origem)) return destino;
  }

  if (categorias.has('contact') || categorias.has('location') ||
      categorias.has('catalog') || categorias.has('status')) {
    return 'other';
  }

  const camadas = getMessageContentLayers(message);
  const possuiTexto = camadas.some(layer =>
    (typeof layer.conversation === 'string' && layer.conversation.trim()) ||
    (typeof layer.extendedTextMessage?.text === 'string' && layer.extendedTextMessage.text.trim())
  );
  return possuiTexto ? 'messages' : 'other';
}

/** Identifica conteúdo enviado pelo usuário, excluindo eventos internos do protocolo. */
function isCountableMessageContent(content) {
  if (!content || typeof content !== 'object') return false;

  return Object.entries(content).some(([type, value]) => {
    if (value == null || NON_USER_MESSAGE_TYPES.has(type)) return false;
    if (type === 'conversation') return typeof value === 'string' && value.trim().length > 0;
    return type.endsWith('Message');
  });
}

module.exports = {
  MESSAGE_WRAPPERS,
  getMessageContentLayers,
  unwrapMessageContent,
  isReactionMessageContent,
  classifyMessageTypes,
  classificarCategoriaAtividade,
  addDocumentMediaCategories,
  addInteractiveMediaCategories,
  isCountableMessageContent,
};
