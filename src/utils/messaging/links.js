'use strict';

const { getMessageContentLayers } = require('./message-content');

const URL_LIKE_REGEX = /(?<![@\w.-])(?:https?:\/\/)?(?:www\.)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s<>()]*)?/gi;
const IPV4_URL_LIKE_REGEX = /(?<![@\w.-])(?:https?:\/\/)?(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?(?:\/[^\s<>()]*)?/gi;
const VALID_DOMAIN_REGEX = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

/** Normaliza um domínio para armazenamento, removendo esquema, www e caminhos. */
function normalizarDominio(valor) {
  if (typeof valor !== 'string') return null;
  let host = valor.trim().toLowerCase();
  if (!host) return null;

  host = host.replace(/^[a-z][a-z\d+.-]*:\/\//i, '');
  host = host.split(/[/?#\s]/, 1)[0];
  host = host.replace(/^www\./i, '').replace(/:\d+$/, '').replace(/\.$/, '');

  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) {
    const octets = host.split('.').map(Number);
    return octets.every(octet => octet >= 0 && octet <= 255) ? host : null;
  }

  if (!VALID_DOMAIN_REGEX.test(host)) return null;
  return host;
}

/** Extrai domínios de URLs ou de endereços sem https:// (ex.: youtube.com). */
function extrairDominiosDeLinks(texto) {
  if (typeof texto !== 'string' || !texto) return [];
  const encontrados = new Set();
  for (const regex of [URL_LIKE_REGEX, IPV4_URL_LIKE_REGEX]) {
    for (const match of texto.matchAll(regex)) {
      const dominio = normalizarDominio(match[0].replace(/[.,!?;:]+$/, ''));
      if (dominio) encontrados.add(dominio);
    }
  }
  return [...encontrados];
}


/**
 * Identifica anúncios de migração falsa de grupo: texto que diz que o grupo
 * atual será apagado/trocado e direciona membros para convites externos.
 * A regra é intencionalmente específica para evitar bloquear links comuns.
 */
function isGroupMigrationSpam(texto) {
  if (typeof texto !== 'string' || !texto) return false;

  const links = [...texto.matchAll(URL_LIKE_REGEX)].map(match => match[0]);
  if (links.length === 0) return false;

  const temConviteOuCanal = links.some(link => {
    const dominio = normalizarDominio(link);
    return dominio === 'chat.whatsapp.com' ||
      (dominio === 'whatsapp.com' && /\/channel\//i.test(link)) ||
      dominio === 't.me' ||
      dominio === 'telegram.me';
  });
  if (!temConviteOuCanal) return false;

  const normalizado = texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const anunciaMigracao = [
    /\b(?:trocando|mudando|migrando|transferindo)\s+de\s+grupo\b/,
    /\b(?:esse|este|o)\s+grupo\s+(?:sera|vai\s+ser)\s+(?:apagado|excluido|deletado|encerrado)\b/,
    /\bentrem?\s+(?:no|para\s+o)\s+novo\s+grupo\b/,
    /\b(?:grupo\s+atual|grupo\s+antigo)\s+(?:sera|vai\s+ser)\s+(?:apagado|excluido|deletado|encerrado)\b/,
  ].some(pattern => pattern.test(normalizado));

  return anunciaMigracao;
}


const PAYMENT_MESSAGE_FIELDS = Object.freeze([
  'sendPaymentMessage',
  'requestPaymentMessage',
  'declinePaymentRequestMessage',
  'cancelPaymentRequestMessage',
  'invoiceMessage',
  'paymentInviteMessage',
  'paymentReminderMessage',
  'splitPaymentMessage',
  'splitPaymentUpdateMessage',
  'paymentDetailsMessage',
]);

/**
 * Detecta os formatos nativos de pagamento do schema atual do Baileys,
 * inclusive em envelopes tempor?rios ou de visualiza??o ?nica.
 */
const PAYMENT_METADATA_SCAN_SKIP_FIELDS = new Set([
  'quotedMessage',
  'messageContextInfo',
  'jpegThumbnail',
  'pngThumbnail',
  'thumbnail',
  'mediaKey',
  'fileSha256',
  'fileEncSha256',
]);

function hasPaymentLinkMetadata(content) {
  const visited = new WeakSet();
  let visitedNodes = 0;

  function visit(value, depth = 0) {
    if (
      !value ||
      typeof value !== 'object' ||
      depth > 12 ||
      visitedNodes >= 600 ||
      visited.has(value) ||
      value instanceof Uint8Array
    ) return false;

    visited.add(value);
    visitedNodes += 1;
    if (Array.isArray(value)) return value.some(item => visit(item, depth + 1));

    if (value.paymentLinkMetadata != null || value.paymentExtendedMetadata != null) return true;

    return Object.entries(value).some(([key, child]) =>
      !PAYMENT_METADATA_SCAN_SKIP_FIELDS.has(key) &&
      child && typeof child === 'object' &&
      visit(child, depth + 1)
    );
  }

  return visit(content);
}

/**
 * Detecta formatos nativos de pagamento e metadados de links do Baileys,
 * inclusive quando estes aparecem numa ExtendedTextMessage ou num envelope.
 */
function isPaymentMessageContent(content) {
  return getMessageContentLayers(content).some(layer =>
    PAYMENT_MESSAGE_FIELDS.some(field => layer[field] != null) ||
    hasPaymentLinkMetadata(layer)
  );
}
/** Permite o domínio exato e seus subdomínios (youtube.com inclui m.youtube.com). */
function dominioEstaPermitido(dominio, listaPermitida = []) {
  const host = normalizarDominio(dominio);
  if (!host || !Array.isArray(listaPermitida)) return false;
  return listaPermitida.some(item => {
    const permitido = normalizarDominio(item);
    return permitido && (host === permitido || host.endsWith(`.${permitido}`));
  });
}

/** A mensagem só passa se todos os domínios nela estiverem na lista branca. */
function todosLinksPermitidos(texto, listaPermitida = []) {
  const dominios = extrairDominiosDeLinks(texto);
  return dominios.length > 0 && dominios.every(dominio => dominioEstaPermitido(dominio, listaPermitida));
}

module.exports = {
  normalizarDominio,
  extrairDominiosDeLinks,
  dominioEstaPermitido,
  todosLinksPermitidos,
  isGroupMigrationSpam,
  isPaymentMessageContent,
};
