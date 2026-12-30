'use strict';

const { unwrapMessageContent } = require('../../utils/message-content');
const { extractInteractiveCommand } = require('./interactive-commands');
const { isGroupStatusPost } = require('../tico-security/message-filter-moderation');

const APPEND_COMMAND_MAX_AGE_SECONDS = 10 * 60;
const APPEND_GROUP_STATUS_MAX_AGE_SECONDS = 24 * 60 * 60;
const APPEND_COMMAND_PREFIXES = ['!', '.', '/', ',', '#'];

function isRecentGroupStatusPost(message, nowSeconds = Date.now() / 1000) {
  const remoteJid = String(message?.key?.remoteJid || '').trim();
  if (!remoteJid.endsWith('@g.us') || !isGroupStatusPost(message)) return false;

  const timestamp = Number(
    message?.messageTimestamp?.toNumber?.() ?? message?.messageTimestamp,
  );
  if (!Number.isFinite(timestamp) || timestamp <= 0) return false;

  const age = nowSeconds - timestamp;
  return age >= -60 && age <= APPEND_GROUP_STATUS_MAX_AGE_SECONDS;
}

// Mantém o nome anterior como alias para consumidores já existentes.
const isRecentGroupStatusAppend = isRecentGroupStatusPost;

function isRecentAppendMessage(message, nowSeconds = Date.now() / 1000) {
  const timestamp = Number(
    message?.messageTimestamp?.toNumber?.() ?? message?.messageTimestamp
  );
  if (!Number.isFinite(timestamp) || timestamp <= 0) return false;

  const age = nowSeconds - timestamp;
  return age >= -60 && age <= APPEND_COMMAND_MAX_AGE_SECONDS;
}

function isRecentPrefixedCommand(message, nowSeconds = Date.now() / 1000) {
  const content = unwrapMessageContent(message?.message) || {};
  const text = [
    content.conversation,
    content.extendedTextMessage?.text,
    content.imageMessage?.caption,
    content.videoMessage?.caption,
    content.documentMessage?.caption,
  ].find(value => typeof value === 'string' && value.trim());

  return Boolean(
    text &&
    APPEND_COMMAND_PREFIXES.some(prefix => text.trimStart().startsWith(prefix)) &&
    isRecentAppendMessage(message, nowSeconds)
  );
}

/**
 * Notify upserts are live. Append upserts can contain offline delivery/history,
 * so only recent prefixed commands and recognised Tico interactive replies pass.
 * The predicate is per-message: a single valid command must never authorise the
 * other historical messages in the same append batch.
 */
function shouldProcessMessageUpsert(type, message, nowSeconds = Date.now() / 1000) {
  // Baileys também emite stubs sintéticos de sistema em notify (por exemplo,
  // GROUP_PARTICIPANT_ADD de Comunidades) sem o campo message. Não são conteúdo
  // enviado pelo utilizador e não devem entrar no router de mensagens.
  if (!message || typeof message !== 'object') return false;
  if (!message.message || typeof message.message !== 'object') return false;

  const groupStatusPost = isGroupStatusPost(message) &&
    String(message.key?.remoteJid || '').trim().endsWith('@g.us');

  if (type === 'notify') {
    return !groupStatusPost || isRecentGroupStatusPost(message, nowSeconds);
  }

  // Status de grupo recebido offline continua elegível enquanto a publicação
  // ainda está dentro das 24 horas de validade. O restante do histórico append
  // continua sujeito à política restritiva de comandos recentes.
  if (type === 'append' && isRecentGroupStatusPost(message, nowSeconds)) return true;

  const isInteractive = Boolean(extractInteractiveCommand(message));
  if (type === 'replace') return isInteractive;
  if (type !== 'append' || !isRecentAppendMessage(message, nowSeconds)) return false;

  // Respostas interactivas históricas também expiram: não executar botões
  // antigos apenas porque o WhatsApp voltou a sincronizar a conversa.
  return isInteractive || isRecentPrefixedCommand(message, nowSeconds);
}

function shouldProcessInteractiveUpsert(type, messages, nowSeconds = Date.now() / 1000) {
  if (type === 'notify') return true;
  if (!Array.isArray(messages)) return false;
  return messages.some(message => shouldProcessMessageUpsert(type, message, nowSeconds));
}

module.exports = {
  shouldProcessInteractiveUpsert,
  shouldProcessMessageUpsert,
  isRecentGroupStatusPost,
  isRecentGroupStatusAppend,
  APPEND_COMMAND_MAX_AGE_SECONDS,
  APPEND_GROUP_STATUS_MAX_AGE_SECONDS,
};
