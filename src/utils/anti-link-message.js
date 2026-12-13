'use strict';

const { unwrapMessageContent } = require('./message-content');

// Formatação invisível pode ser inserida no meio de uma URL para escapar
// de filtros textuais. A remoção ocorre somente na cópia usada pela análise.
const INVISIBLE_FORMATTING_CHARS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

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
      if (key === 'quotedMessage' || key === 'groupMentions') continue;
      if (child && typeof child === 'object') visit(child, depth + 1);
    }
  }

  visit(root);
  return [...found];
}

/** Cartão nativo de convite é um link mesmo quando não há URL no texto. */
function hasNativeGroupInviteMessage(messageContent) {
  const root = unwrapMessageContent(messageContent);
  const invite = root?.groupInviteMessage;
  const code = String(invite?.inviteCode || '').trim();
  return /^[A-Za-z0-9_-]{8,}$/.test(code);
}

module.exports = {
  normalizarTextoParaDeteccaoLinks,
  extrairGruposMencionadosExternos,
  hasNativeGroupInviteMessage,
};
