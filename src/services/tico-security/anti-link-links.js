'use strict';

const { getMessageContentLayers } = require('../../utils/message-content');

const URL_LIKE_REGEX = /(?<![@\w.-])(?:https?:\/\/)?(?:www\.)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:[/?#][^\s<>()]*)?/gi;
const IPV4_URL_LIKE_REGEX = /(?<![@\w.-])(?:https?:\/\/)?(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?(?:[/?#][^\s<>()]*)?/gi;
const VALID_DOMAIN_REGEX = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const TRAILING_URL_PUNCTUATION_REGEX = /[.,!?;:]+$/;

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

const PAYMENT_METADATA_SCAN_SKIP_FIELDS = new Set([
  'quotedMessage',
  'messageContextInfo',
  'jpegThumbnail',
  'pngThumbnail',
  'thumbnail',
  'mediaKey',
  'fileSha256',
  'fileEncSha256',
  'firstScanSidecar',
  'scansSidecar',
  'streamingSidecar',
]);

function normalizarHost(hostname) {
  let host = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
  if (!host) return null;

  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) {
    const octets = host.split('.').map(Number);
    return octets.every(octet => octet >= 0 && octet <= 255) ? host : null;
  }

  return VALID_DOMAIN_REGEX.test(host) ? host : null;
}

/** Normaliza um domínio para armazenamento, removendo esquema, www e caminho. */
function normalizarDominio(valor) {
  if (typeof valor !== 'string') return null;
  let input = valor.trim();
  if (!input) return null;

  let host = input;
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(input) || input.startsWith('//')) {
    try {
      const parsed = new URL(input.startsWith('//') ? 'https:' + input : input);
      host = parsed.hostname;
    } catch {
      return null;
    }
  } else {
    host = host.split(/[/?#\s]/, 1)[0];
    if (host.includes('@')) return null;
    host = host.replace(/:\d+$/, '');
  }

  host = host.replace(/^www\./i, '');
  return normalizarHost(host);
}

function parseUrlCandidate(candidate) {
  if (typeof candidate !== 'string' || !candidate.trim()) return null;
  const value = candidate.trim();
  const withProtocol = value.startsWith('//')
    ? 'https:' + value
    : /^[a-z][a-z\d+.-]*:\/\//i.test(value)
      ? value
      : 'https://' + value;

  try {
    const parsed = new URL(withProtocol);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    if (parsed.username || parsed.password) return null;

    const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
    const domain = normalizarHost(hostname);
    if (!domain) return null;

    return { url: parsed, hostname: domain };
  } catch {
    return null;
  }
}

/**
 * Extrai candidatos com os seus offsets originais. Os offsets permitem retirar
 * apenas URLs reconhecidas sem apagar texto parecido com um domínio legítimo.
 */
function extrairCandidatosDeUrl(texto) {
  if (typeof texto !== 'string' || !texto) return [];
  const found = [];

  for (const regex of [URL_LIKE_REGEX, IPV4_URL_LIKE_REGEX]) {
    for (const match of texto.matchAll(regex)) {
      const raw = match[0];
      const candidate = raw.replace(TRAILING_URL_PUNCTUATION_REGEX, '');
      if (!candidate) continue;

      const parsed = parseUrlCandidate(candidate);
      if (!parsed) continue;

      found.push({
        value: candidate,
        start: match.index,
        end: match.index + candidate.length,
        hostname: parsed.hostname,
        pathname: parsed.url.pathname,
        search: parsed.url.search,
      });
    }
  }

  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const unique = [];
  for (const item of found) {
    const previous = unique[unique.length - 1];
    if (previous && item.start < previous.end) {
      if (item.end > previous.end) previous.end = item.end;
      continue;
    }
    unique.push(item);
  }
  return unique;
}

/** Extrai domínios de URLs ou de endereços sem https:// (ex.: youtube.com). */
function extrairDominiosDeLinks(texto) {
  return [...new Set(extrairCandidatosDeUrl(texto)
    .map(item => normalizarDominio(item.hostname))
    .filter(Boolean))];
}

/** Identifica uma referência real a convite de grupo ou canal do WhatsApp. */
function classificarLinkConviteWhatsApp(candidate) {
  const parsed = typeof candidate === 'string'
    ? parseUrlCandidate(candidate)
    : candidate && typeof candidate.hostname === 'string'
      ? candidate
      : null;
  if (!parsed) return null;

  const host = parsed.hostname.toLowerCase().replace(/^www\./i, '');
  const pathname = String(parsed.pathname || '').toLowerCase();

  if (host === 'chat.whatsapp.com' && pathname.length > 1) return 'group';
  if (host === 'whatsapp.com' && /^\/channel\/[^/]+(?:\/|$)/i.test(pathname)) return 'channel';
  return null;
}

function contemLinkConviteWhatsApp(texto) {
  return extrairCandidatosDeUrl(String(texto || '')).some(candidate =>
    classificarLinkConviteWhatsApp(candidate) !== null
  );
}

/**
 * Remove links reconhecidos de grupo/canal (e, opcionalmente, Telegram) da
 * análise comum. Domínios parecidos permanecem intactos para o Anti-Link normal.
 */
function removerLinksDeGrupoDaAnalise(texto, incluirTelegram = false) {
  const source = String(texto || '');
  const candidates = extrairCandidatosDeUrl(source);
  const ranges = candidates.filter(candidate => {
    if (classificarLinkConviteWhatsApp(candidate)) return true;
    if (!incluirTelegram) return false;
    const host = candidate.hostname.toLowerCase().replace(/^www\./i, '');
    return ['t.me', 'telegram.me'].includes(host) && candidate.pathname.length > 1;
  });

  if (!ranges.length) return source;
  let output = '';
  let cursor = 0;
  for (const range of ranges) {
    if (range.start < cursor) continue;
    output += source.slice(cursor, range.start) + ' ';
    cursor = range.end;
  }
  return output + source.slice(cursor);
}

/** Permite o domínio exacto e os seus subdomínios (youtube.com inclui m.youtube.com). */
function dominioEstaPermitido(dominio, listaPermitida = []) {
  const host = normalizarDominio(dominio);
  if (!host || !Array.isArray(listaPermitida)) return false;
  return listaPermitida.some(item => {
    const allowed = normalizarDominio(item);
    return allowed && (host === allowed || host.endsWith('.' + allowed));
  });
}

/** A mensagem só passa se todos os domínios nela estiverem na lista branca. */
function todosLinksPermitidos(texto, listaPermitida = []) {
  const domains = extrairDominiosDeLinks(texto);
  return domains.length > 0 && domains.every(domain => dominioEstaPermitido(domain, listaPermitida));
}

/**
 * Detecta anúncios de migração falsa com convite real de grupo/canal ou
 * ligação de Telegram. O anfitrião é validado por igualdade, nunca por substring.
 */
function isGroupMigrationSpam(texto) {
  if (typeof texto !== 'string' || !texto) return false;

  const hasMigrationTarget = extrairCandidatosDeUrl(texto).some(candidate => {
    if (classificarLinkConviteWhatsApp(candidate)) return true;
    const host = candidate.hostname.toLowerCase().replace(/^www\./i, '');
    return ['t.me', 'telegram.me'].includes(host) && candidate.pathname.length > 1;
  });
  if (!hasMigrationTarget) return false;

  const normalized = texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  return [
    /\b(?:trocando|mudando|migrando|transferindo)\s+de\s+grupo\b/,
    /\b(?:esse|este|o)\s+grupo\s+(?:sera|vai\s+ser)\s+(?:apagado|excluido|deletado|encerrado)\b/,
    /\bentrem?\s+(?:no|para\s+o)\s+novo\s+grupo\b/,
    /\b(?:grupo\s+atual|grupo\s+antigo)\s+(?:sera|vai\s+ser)\s+(?:apagado|excluido|deletado|encerrado)\b/,
  ].some(pattern => pattern.test(normalized));
}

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

/** Reconhece mensagens nativas de pagamento em todas as camadas de envelopes. */
function isPaymentMessageContent(content) {
  return getMessageContentLayers(content).some(layer =>
    PAYMENT_MESSAGE_FIELDS.some(field => layer[field] != null) ||
    hasPaymentLinkMetadata(layer)
  );
}

module.exports = {
  normalizarDominio,
  extrairCandidatosDeUrl,
  extrairDominiosDeLinks,
  classificarLinkConviteWhatsApp,
  contemLinkConviteWhatsApp,
  removerLinksDeGrupoDaAnalise,
  dominioEstaPermitido,
  todosLinksPermitidos,
  isGroupMigrationSpam,
  isPaymentMessageContent,
};
