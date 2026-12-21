'use strict';

const { unwrapMessageContent } = require('../../utils/message-content');

// Formatação invisível pode ser inserida no meio de uma URL para escapar
// de filtros textuais. A remoção ocorre somente na cópia usada pela análise.
const INVISIBLE_FORMATTING_CHARS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const PORTUGUESE_CONNECTORS_AFTER_PONTO = new Set([
  'com', 'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas',
  'num', 'numa', 'nuns', 'numas', 'ao', 'aos', 'a', 'o', 'os', 'as',
  'um', 'uma', 'uns', 'umas',
]);

const COMMON_DOMAIN_SUFFIXES = new Set([
  'com', 'net', 'org', 'edu', 'gov', 'mil', 'int', 'br', 'pt', 'uk', 'us',
  'ca', 'au', 'de', 'fr', 'es', 'it', 'nl', 'eu', 'io', 'co', 'me', 'tv',
  'xyz', 'online', 'site', 'app', 'dev', 'ai', 'info', 'biz', 'shop', 'store',
  'tech', 'cloud', 'blog', 'news', 'digital', 'pro',
]);

// Palavras comuns imediatamente antes de "ponto" indicam uma expressão em
// português, não um endereço ("no ponto com calma", "um ponto final").
const PORTUGUESE_WORDS_BEFORE_PONTO = new Set([
  'a', 'ao', 'aos', 'as', 'com', 'da', 'das', 'de', 'do', 'dos', 'em',
  'na', 'nas', 'no', 'nos', 'num', 'numa', 'nuns', 'numas', 'o', 'os',
  'um', 'uma', 'uns', 'umas', 'meu', 'minha', 'meus', 'minhas', 'este',
  'esta', 'estes', 'estas', 'esse', 'essa', 'esses', 'essas', 'aquele',
  'aquela', 'aqueles', 'aquelas', 'algum', 'alguma', 'alguns', 'algumas',
  'cada', 'qualquer', 'outro', 'outra', 'outros', 'outras',
]);

const LINK_TEXT_FIELDS = new Set([
  'conversation',
  'text',
  'caption',
  'title',
  'description',
  'canonicalUrl',
  'matchedText',
  'url',
  'sourceUrl',
  'vcard',
  'fileName',
  'address',
  'name',
  'comment',
  'body',
  'footer',
  'hydratedContentText',
  'hydratedFooterText',
  'displayText',
  'buttonParamsJson',
  'groupName',
  'groupSubject',
  'orderTitle',
  'paymentNoteMsgBody',
  'clientUrl',
  'qrUrl',
]);

// Alguns formatos de pagamento usam uma nota como string direta, em vez de
// encapsul?-la num objeto Message do protocolo. Limitamos a leitura aos campos
// pr?prios dos payloads de pagamento para n?o varrer metadados arbitr?rios.
const PAYMENT_NOTE_MESSAGE_FIELDS = new Set([
  'requestPaymentMessage',
  'sendPaymentMessage',
]);

const SKIP_FIELDS = new Set([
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

const MEDIA_MESSAGE_FIELDS = new Set([
  'imageMessage',
  'videoMessage',
  'audioMessage',
  'documentMessage',
  'stickerMessage',
]);

function normalizarTextoParaDeteccaoLinks(value) {
  if (typeof value !== 'string') return '';

  let normalized = value
    .normalize('NFKC')
    .replace(INVISIBLE_FORMATTING_CHARS, '')
    .replace(/\bhxxps?:\/\//gi, esquema => esquema.toLowerCase().startsWith('hxxps') ? 'https://' : 'http://')
    .replace(/[\[(]\s*(?:\.|dot|ponto)\s*[\])]/gi, '.')
    .replace(/\{\s*(?:\.|dot|ponto)\s*\}/gi, '.');

  // "site dot subdomínio dot com" pode exigir mais de uma passagem.
  // Em português, "ponto de ônibus", "ponto da rua" e expressões semelhantes
  // são texto comum. Não interprete "ponto" como separador de domínio quando
  // a palavra seguinte é uma preposição/artigo seguida de outra palavra.
  for (let tentativa = 0; tentativa < 4; tentativa += 1) {
    const next = normalized.replace(
      /([a-z0-9-])\s+(dot|ponto)\s+([a-z]{2,})(?=[\s/:?#]|$)/gi,
      (match, leftChar, separator, rightLabel, offset, source) => {
        if (separator.toLowerCase() === 'ponto') {
          const before = source.slice(0, offset + leftChar.length);
          const previousWord = before.match(/[\p{L}][\p{L}\p{M}-]*\s*$/u)?.[0]
            ?.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
          if (previousWord && PORTUGUESE_WORDS_BEFORE_PONTO.has(previousWord)) return match;

          // Só converte "ponto" em separador quando a cadeia termina num
          // sufixo de domínio conhecido; "assunto ponto final" continua texto.
          const tail = source.slice(offset + match.length);
          const suffixes = [rightLabel.toLowerCase()];
          let remaining = tail;
          let nextSuffix;
          while ((nextSuffix = remaining.match(/^\s+(?:dot|ponto)\s+([a-z]{2,})(?=[\s/:?#]|$)/i))) {
            suffixes.push(nextSuffix[1].toLowerCase());
            remaining = remaining.slice(nextSuffix[0].length);
          }
          if (!COMMON_DOMAIN_SUFFIXES.has(suffixes[suffixes.length - 1])) return match;
          if (PORTUGUESE_CONNECTORS_AFTER_PONTO.has(rightLabel.toLowerCase()) &&
              /^\s+[\p{L}][\p{L}\p{M}-]*/u.test(tail)) return match;
        }
        return leftChar + '.' + rightLabel;
      },
    );
    if (next === normalized) break;
    normalized = next;
  }

  return normalized;
}
function isGroupJid(value) {
  return typeof value === 'string' && /^[^@\s]+@g\.us$/i.test(value.trim());
}

function groupJidFromMention(mention) {
  if (isGroupJid(mention)) return mention.trim();
  if (!mention || typeof mention !== 'object') return null;
  const candidates = [mention.groupJid, mention.group_jid, mention.groupId, mention.jid, mention.id];
  return candidates.find(isGroupJid)?.trim() || null;
}

/**
 * Extrai somente campos textuais que podem ser exibidos/clicados no WhatsApp.
 * Isso inclui noteMessage dentro de RequestPaymentMessage/SendPaymentMessage,
 * mas ignora mídia binária, metadados de protocolo e mensagens citadas.
 */
function extractMessageTextForLinkDetection(messageContent, maxLength = 12000) {
  const root = unwrapMessageContent(messageContent);
  const chunks = [];
  const visited = new WeakSet();
  let totalLength = 0;
  let visitedNodes = 0;

  function visit(value, key = '', parentKey = '', depth = 0) {
    if (!value || depth > 14 || visitedNodes > 1200 || totalLength >= maxLength) return;

    if (typeof value === 'string') {
      const isMediaUrl = key === 'url' && MEDIA_MESSAGE_FIELDS.has(parentKey);
      const isPaymentNoteText =
        (key === 'noteMessage' && PAYMENT_NOTE_MESSAGE_FIELDS.has(parentKey)) ||
        ((key === 'note' || key === 'invoiceNote') && parentKey === 'invoiceMessage');
      const isTextField = LINK_TEXT_FIELDS.has(key) || isPaymentNoteText;
      if (!isMediaUrl && isTextField && value.trim()) {
        const remaining = maxLength - totalLength;
        const text = value.trim().slice(0, remaining);
        if (text) {
          chunks.push(text);
          totalLength += text.length + 1;
        }
      }
      return;
    }

    if (typeof value !== 'object') return;
    if (visited.has(value)) return;
    visited.add(value);
    visitedNodes += 1;

    if (Array.isArray(value)) {
      for (const item of value) visit(item, key, parentKey, depth + 1);
      return;
    }

    for (const [childKey, child] of Object.entries(value)) {
      if (SKIP_FIELDS.has(childKey)) continue;
      visit(child, childKey, key, depth + 1);
    }
  }

  visit(root);
  return chunks.join(' ');
}

/**
 * Retorna apenas referências estruturadas a OUTROS grupos.
 * mentionedJid e nonJidMentions são deliberadamente ignorados: marcar
 * pessoas ou usar @all, por si só, não é violação do Anti-Link.
 * Mensagens citadas também são ignoradas para não punir quem apenas responde
 * a uma mensagem antiga que continha uma referência externa.
 */
function extrairGruposMencionadosExternos(messageContent, currentGroupJid) {
  const root = unwrapMessageContent(messageContent);
  const current = typeof currentGroupJid === 'string' ? currentGroupJid.trim().toLowerCase() : '';
  const found = new Set();
  const visited = new WeakSet();

  function visit(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 12 || visited.has(value)) return;
    visited.add(value);

    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }

    if (value.groupMentions != null) {
      const mentions = Array.isArray(value.groupMentions) ? value.groupMentions : [value.groupMentions];
      for (const mention of mentions) {
        const groupJid = groupJidFromMention(mention);
        if (groupJid && groupJid.toLowerCase() !== current) found.add(groupJid);
      }
    }

    for (const [key, child] of Object.entries(value)) {
      if (SKIP_FIELDS.has(key) || key === 'groupMentions') continue;
      if (child && typeof child === 'object') visit(child, depth + 1);
    }
  }

  visit(root);
  return [...found];
}

/** Cartão nativo de convite é um link mesmo quando não há URL no texto. */
function hasNativeGroupInviteMessage(messageContent, currentGroupJid = null) {
  const root = unwrapMessageContent(messageContent);
  const visited = new WeakSet();

  function visit(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 14 || visited.has(value)) return false;
    visited.add(value);

    if (Array.isArray(value)) return value.some(item => visit(item, depth + 1));

    const invite = value.groupInviteMessage;
    const code = String(invite?.inviteCode || '').trim();
    const targetGroupJid = typeof invite?.groupJid === 'string'
      ? invite.groupJid.trim().toLowerCase()
      : '';
    const currentGroup = typeof currentGroupJid === 'string'
      ? currentGroupJid.trim().toLowerCase()
      : '';
    if (/^[A-Za-z0-9_-]{8,}$/.test(code) && (!targetGroupJid || targetGroupJid !== currentGroup)) {
      return true;
    }
    return Object.entries(value).some(([key, child]) =>
      !SKIP_FIELDS.has(key) && child && typeof child === 'object' && visit(child, depth + 1)
    );
  }

  return visit(root);
}

module.exports = {
  normalizarTextoParaDeteccaoLinks,
  extractMessageTextForLinkDetection,
  extrairGruposMencionadosExternos,
  hasNativeGroupInviteMessage,
};
