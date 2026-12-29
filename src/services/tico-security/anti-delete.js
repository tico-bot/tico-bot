'use strict';

const { WAMessageStubType } = require('@whiskeysockets/baileys');
const { getMessageContentLayers } = require('../../utils/message-content');
const {
  normalizarJid,
  normalizarJidUsuario,
  getSenderJid,
  getAlternateSenderJids,
  isGroupJid,
} = require('../../utils/identity');
const { getCachedGrupoConfig } = require('../tico-router/group-config-cache');

const ANTI_DELETE_TTL_MS = 5 * 60 * 1000;
const ANTI_DELETE_MAX_TEXT_LENGTH = 10_000;
const ANTI_DELETE_MAX_PER_GROUP = 100;
const ANTI_DELETE_MAX_TOTAL = 2_000;

function extrairTextoPuro(message) {
  const layers = getMessageContentLayers(message);
  if (!layers.length) return null;

  // Conteúdo de visualização única nunca entra no cache do Anti-Delete.
  const possuiViewOnce = layers.some(layer =>
    layer?.viewOnceMessage ||
    layer?.viewOnceMessageV2 ||
    layer?.viewOnceMessageV2Extension
  );
  if (possuiViewOnce) return null;

  const content = layers[layers.length - 1];
  if (!content || typeof content !== 'object') return null;

  const allowedFields = new Set([
    'conversation',
    'extendedTextMessage',
    'messageContextInfo',
    'senderKeyDistributionMessage',
  ]);
  if (Object.entries(content).some(([field, value]) =>
    value != null && !allowedFields.has(field)
  )) return null;

  const text = typeof content.conversation === 'string'
    ? content.conversation
    : typeof content.extendedTextMessage?.text === 'string'
      ? content.extendedTextMessage.text
      : '';

  if (!text.trim() || text.length > ANTI_DELETE_MAX_TEXT_LENGTH) return null;
  return text;
}

function extrairJidAutor(message) {
  const candidatos = [getSenderJid(message), ...getAlternateSenderJids(message)]
    .map(normalizarJidUsuario)
    .filter(Boolean);

  // Prefere PN para a menção quando o Baileys disponibiliza os dois aliases.
  return candidatos.find(jid => jid.endsWith('@s.whatsapp.net')) ||
    candidatos.find(jid => jid.endsWith('@lid')) ||
    null;
}

function createAntiDeleteService({
  getGroupConfig = getCachedGrupoConfig,
  now = Date.now,
  ttlMs = ANTI_DELETE_TTL_MS,
  maxPerGroup = ANTI_DELETE_MAX_PER_GROUP,
  maxTotal = ANTI_DELETE_MAX_TOTAL,
  logger = console,
} = {}) {
  if (typeof getGroupConfig !== 'function') {
    throw new TypeError('Anti-Delete exige uma função para consultar a configuração do grupo.');
  }

  // A chave inclui o grupo porque os IDs de mensagem só são únicos dentro do chat.
  const entries = new Map();
  const groupEntries = new Map();
  // Revogações são consumidas por ID/grupo, mesmo se uma terceira sessão reentregar o original.
  const revokedIds=new Map();

  function cacheKey(groupJid, messageId) {
    return JSON.stringify([groupJid, messageId]);
  }

  function removeEntry(key) {
    const entry = entries.get(key);
    if (!entry) return false;

    entries.delete(key);
    const keys = groupEntries.get(entry.groupJid);
    if (keys) {
      keys.delete(key);
      if (keys.size === 0) groupEntries.delete(entry.groupJid);
    }
    return true;
  }

  function pruneExpired() {
    const timestamp = now();
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= timestamp) removeEntry(key);
    }
    for(const [key,expires] of revokedIds)if(expires<=timestamp)revokedIds.delete(key);
  }

  function clearGroup(groupJid) {
    const normalized = normalizarJid(groupJid);
    if (!normalized) return 0;

    const keys = groupEntries.get(normalized);
    if (!keys) return 0;

    const removed = keys.size;
    for (const key of Array.from(keys)) removeEntry(key);
    return removed;
  }

  function storeMessage(message, groupJid, text) {
    const messageId = String(message.key.id).trim();
    const key = cacheKey(groupJid, messageId);

    // Uma reentrega posterior à revogação nunca restaura o cache.
    if(revokedIds.has(key))return false;
    removeEntry(key);

    let groupKeys = groupEntries.get(groupJid);
    if (!groupKeys) {
      groupKeys = new Set();
      groupEntries.set(groupJid, groupKeys);
    }

    while (groupKeys.size >= maxPerGroup) {
      const oldestKey = groupKeys.values().next().value;
      if (!oldestKey) break;
      removeEntry(oldestKey);
    }

    while (entries.size >= maxTotal) {
      const oldestKey = entries.keys().next().value;
      if (!oldestKey) break;
      removeEntry(oldestKey);
    }

    groupKeys = groupEntries.get(groupJid);
    if (!groupKeys) {
      groupKeys = new Set();
      groupEntries.set(groupJid, groupKeys);
    }

    const entry = {
      groupJid,
      messageId,
      text,
      authorJid: extrairJidAutor(message),
      expiresAt: now() + ttlMs,
    };

    entries.set(key, entry);
    groupKeys.add(key);
    return true;
  }

  async function captureMessage(message) {
    const groupJid = normalizarJid(message?.key?.remoteJid);
    if (!isGroupJid(groupJid) || message?.key?.fromMe === true) return false;

    const messageId = message?.key?.id;
    if (typeof messageId !== 'string' || !messageId.trim()) return false;

    const text = extrairTextoPuro(message);
    if (text == null) return false;

    pruneExpired();

    let config;
    try {
      config = await getGroupConfig(groupJid);
    } catch (error) {
      logger.warn('[AntiDelete] Não foi possível consultar a configuração do grupo:', error?.message || error);
      return false;
    }

    if (config?.antiDeleteAtivo !== true) return false;
    return storeMessage(message, groupJid, text);
  }

  async function handleMessagesUpdate(sock, updates) {
    const batch = Array.isArray(updates) ? updates : [];

    for (const item of batch) {
      if (item?.update?.messageStubType !== WAMessageStubType.REVOKE) continue;

      const groupJid = normalizarJid(item?.key?.remoteJid);
      const messageId = item?.key?.id;
      if (!isGroupJid(groupJid) || typeof messageId !== 'string' || !messageId.trim()) continue;

      pruneExpired();
      const key = cacheKey(groupJid, messageId);
      if(revokedIds.has(key))continue;
      revokedIds.set(key,now()+ttlMs);
      while(revokedIds.size>maxTotal)revokedIds.delete(revokedIds.keys().next().value);

      // No evento de revogação do Baileys, key.fromMe identifica quem apagou
      // (o autor da revogação), não o autor da mensagem original.
      // Assim, exclusões feitas pelo próprio Tico pelos filtros não são recuperadas.
      const apagadaPeloTico =
        item?.key?.fromMe === true ||
        item?.update?.key?.fromMe === true;
      if (apagadaPeloTico) {
        removeEntry(key);
        continue;
      }

      const entry = entries.get(key);
      if (!entry) continue;

      // A entrada é consumida mesmo quando o recurso foi desligado entretanto.
      removeEntry(key);

      let config;
      try {
        config = await getGroupConfig(groupJid);
      } catch (error) {
        logger.warn('[AntiDelete] Não foi possível validar a configuração durante uma revogação:', error?.message || error);
        continue;
      }
      if (config?.antiDeleteAtivo !== true) continue;

      const autor = entry.authorJid;
      const linhaAutor = autor
        ? ' · Autor: @' + autor.split('@')[0]
        : ' · Autor não identificado';
      const text = [
        '🗑️ *ANTI-DELETE*' + linhaAutor,
        '',
        '📝 *Conteúdo recuperado:*',
        entry.text,
      ].join('\n');

      try {
        await sock.sendMessage(groupJid, {
          text,
          ...(autor ? { mentions: [autor] } : {}),
        });
      } catch (error) {
        logger.error('[AntiDelete] Falha ao reenviar a mensagem de texto:', error?.message || error);
      }
    }
  }

  function register(sock) {
    if (!sock?.ev || typeof sock.ev.on !== 'function') {
      throw new TypeError('Anti-Delete exige um socket com event emitter.');
    }

    async function onMessagesUpsert({ messages, type } = {}) {
      if (type !== 'notify' || !Array.isArray(messages)) return;
      for (const message of messages) {
        try {
          await captureMessage(message);
        } catch (error) {
          logger.error('[AntiDelete] Falha ao guardar uma mensagem de texto:', error?.message || error);
        }
      }
    }

    async function onMessagesUpdate(updates) {
      try {
        await handleMessagesUpdate(sock, updates);
      } catch (error) {
        logger.error('[AntiDelete] Falha ao processar messages.update:', error?.message || error);
      }
    }

    sock.ev.on('messages.upsert', onMessagesUpsert);
    sock.ev.on('messages.update', onMessagesUpdate);

    let disposed = false;
    return () => {
      if (disposed) return false;
      disposed = true;
      sock.ev.off?.('messages.upsert', onMessagesUpsert);
      sock.ev.off?.('messages.update', onMessagesUpdate);
      return true;
    };
  }

  return {
    captureMessage,
    handleMessagesUpdate,
    register,
    clearGroup,
    pruneExpired,
    getCacheSize: () => entries.size,
  };
}

const antiDeleteService = createAntiDeleteService();

module.exports = {
  ...antiDeleteService,
  createAntiDeleteService,
  extrairTextoPuro,
  ANTI_DELETE_TTL_MS,
  ANTI_DELETE_MAX_TEXT_LENGTH,
  ANTI_DELETE_MAX_PER_GROUP,
  ANTI_DELETE_MAX_TOTAL,
};
