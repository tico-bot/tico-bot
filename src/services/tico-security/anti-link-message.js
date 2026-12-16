'use strict';

const { unwrapMessageContent } = require('../../utils/message-content');

// Formatação invisível pode ser inserida no meio de uma URL para escapar
// de filtros textuais. A remoção ocorre somente na cópia usada pela análise.
const INVISIBLE_FORMATTING_CHARS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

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
  return typeof value === 'string' ? value.replace(INVISIBLE_FORMATTING_CHARS, '') : '';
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
      const isTextField = LINK_TEXT_FIELDS.has(key);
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
function hasNativeGroupInviteMessage(messageContent) {
  const root = unwrapMessageContent(messageContent);
  const visited = new WeakSet();

  function visit(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 14 || visited.has(value)) return false;
    visited.add(value);

    if (Array.isArray(value)) return value.some(item => visit(item, depth + 1));

    const invite = value.groupInviteMessage;
    const code = String(invite?.inviteCode || '').trim();
    if (/^[A-Za-z0-9_-]{8,}$/.test(code)) return true;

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
