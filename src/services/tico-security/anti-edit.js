'use strict';

const {
  normalizarJid,
  normalizarJidUsuario,
  getSenderJid,
  getAlternateSenderJids,
  isGroupJid,
} = require('../../utils/identity');
const { getMessageContentLayers } = require('../../utils/message-content');
const { getCachedGrupoConfig } = require('../tico-router/group-config-cache');

const ANTI_EDIT_TTL_MS = 5 * 60 * 1000;
const ANTI_EDIT_MAX_TEXT_LENGTH = 10_000;
const ANTI_EDIT_MAX_PER_GROUP = 100;
const ANTI_EDIT_MAX_TOTAL = 2_000;

function extrairTextoPuro(message) {
  const layers = getMessageContentLayers(message);
  if (!layers.length) return null;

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

  if (!text.trim() || text.length > ANTI_EDIT_MAX_TEXT_LENGTH) return null;
  return text;
}

function extrairJidAutor(message) {
  const candidatos = [getSenderJid(message), ...getAlternateSenderJids(message)]
    .map(normalizarJidUsuario)
    .filter(Boolean);

  return candidatos.find(jid => jid.endsWith('@s.whatsapp.net')) ||
    candidatos.find(jid => jid.endsWith('@lid')) ||
    null;
}

function createAntiEditService({
  getGroupConfig = getCachedGrupoConfig,
  now = Date.now,
  ttlMs = ANTI_EDIT_TTL_MS,
  maxPerGroup = ANTI_EDIT_MAX_PER_GROUP,
  maxTotal = ANTI_EDIT_MAX_TOTAL,
  logger = console,
} = {}) {
  if (typeof getGroupConfig !== 'function') {
    throw new TypeError('Anti-Edit exige uma função para consultar a configuração do grupo.');
  }

  const entries = new Map();
  const groupEntries = new Map();
  // A mesma edição pode chegar pelos sockets Admin e Sentinela.
  // A assinatura inclui o texto editado para preservar edições sucessivas reais.
  const processedUpdates = new Map();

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
    // Uma cópia atrasada de outra observadora não pode restaurar o texto anterior à edição.
    if(entries.has(key))return false;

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

    entries.set(key, {
      groupJid,
      messageId,
      text,
      authorJid: extrairJidAutor(message),
      expiresAt: now() + ttlMs,
    });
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
      logger.warn('[AntiEdit] Não foi possível consultar a configuração do grupo:', error?.message || error);
      return false;
    }

    if (config?.antiEditAtivo !== true) return false;
    return storeMessage(message, groupJid, text);
  }

  async function handleMessagesUpdate(sock, updates) {
    const batch = Array.isArray(updates) ? updates : [];

    for (const item of batch) {
      const groupJid = normalizarJid(item?.key?.remoteJid);
      const messageId = item?.key?.id;
      if (!isGroupJid(groupJid) || typeof messageId !== 'string' || !messageId.trim()) continue;

      pruneExpired();
      const key = cacheKey(groupJid, messageId);

      // Mensagens editadas pelo próprio Tico não são parte do histórico do Anti-Edit.
      if (item?.key?.fromMe === true || item?.update?.key?.fromMe === true) {
        removeEntry(key);
        continue;
      }

      const entry = entries.get(key);
      if (!entry) continue;

      const editedWrapper = item?.update?.message?.editedMessage;
      if (!editedWrapper || typeof editedWrapper !== 'object') continue;

      const editedText = extrairTextoPuro(editedWrapper.message);
      if (editedText == null || editedText === entry.text) continue;

      let config;
      try {
        config = await getGroupConfig(groupJid);
      } catch (error) {
        logger.warn('[AntiEdit] Não foi possível validar a configuração durante uma edição:', error?.message || error);
        continue;
      }

      if (config?.antiEditAtivo !== true) {
        removeEntry(key);
        continue;
      }

      const updateSignature = JSON.stringify([groupJid, messageId, editedText]);
      const updatedAt = now();
      const previousUpdateAt = processedUpdates.get(updateSignature);
      if (Number.isFinite(previousUpdateAt) && updatedAt - previousUpdateAt <= ttlMs) continue;
      processedUpdates.set(updateSignature, updatedAt);
      if (processedUpdates.size > maxTotal || processedUpdates.size % 128 === 0) {
        for (const [signature, timestamp] of processedUpdates) {
          if (updatedAt - timestamp > ttlMs || processedUpdates.size > maxTotal) {
            processedUpdates.delete(signature);
          }
          if (processedUpdates.size <= maxTotal && processedUpdates.size % 128 !== 0) break;
        }
      }

      const autor = entry.authorJid;
      const identificacaoAutor = autor
        ? '@' + autor.split('@')[0]
        : 'não identificado';
      const formatarLinhasMensagem = mensagem => mensagem
        .split(/\r?\n/u)
        .map(linha => linha.trim() ? '┋• ' + linha : '┋');
      const text = [
        '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┓',
        '┋✦ RESPOSTA ✦',
        '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┛',
        '┋• ✏️ *ANTI-EDIT* · Autor: *' + identificacaoAutor + '*',
        '┋',
        '┋✧ 📝 Mensagem original: ✧',
        ...formatarLinhasMensagem(entry.text),
        '┋',
        '┋✧ 📝 Mensagem editada: ✧',
        ...formatarLinhasMensagem(editedText),
        '┋━━━━━━━━━━━━━━━━━━━━',
      ].join('\n');

      // Guarda a última versão para que edições sucessivas mostrem a comparação correcta.
      entry.text = editedText;

      try {
        await sock.sendMessage(groupJid, {
          text,
          ...(autor ? { mentions: [autor] } : {}),
        });
      } catch (error) {
        logger.error('[AntiEdit] Falha ao informar uma mensagem editada:', error?.message || error);
      }
    }
  }

  function register(sock) {
    if (!sock?.ev || typeof sock.ev.on !== 'function') {
      throw new TypeError('Anti-Edit exige um socket com event emitter.');
    }

    async function onMessagesUpsert({ messages, type } = {}) {
      if (type !== 'notify' || !Array.isArray(messages)) return;
      for (const message of messages) {
        try {
          await captureMessage(message);
        } catch (error) {
          logger.error('[AntiEdit] Falha ao guardar uma mensagem de texto:', error?.message || error);
        }
      }
    }

    async function onMessagesUpdate(updates) {
      try {
        await handleMessagesUpdate(sock, updates);
      } catch (error) {
        logger.error('[AntiEdit] Falha ao processar messages.update:', error?.message || error);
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

const antiEditService = createAntiEditService();

module.exports = {
  ...antiEditService,
  createAntiEditService,
  extrairTextoPuro,
  ANTI_EDIT_TTL_MS,
  ANTI_EDIT_MAX_TEXT_LENGTH,
  ANTI_EDIT_MAX_PER_GROUP,
  ANTI_EDIT_MAX_TOTAL,
};
