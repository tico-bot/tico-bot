'use strict';

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 20_000;

/**
 * Memoriza a Promise de uma etapa de filtros pela chave original da mensagem.
 * Admin e Sentinela recebem IDs iguais, mesmo quando o participant JID muda
 * entre PN e LID; por isso o identificador é limitado a conversa + message ID.
 */
function createMessageProcessingMemo({
  ttlMs = DEFAULT_TTL_MS,
  maxEntries = DEFAULT_MAX_ENTRIES,
} = {}) {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new TypeError('ttlMs inválido.');
  if (!Number.isInteger(maxEntries) || maxEntries < 1) throw new TypeError('maxEntries inválido.');

  const entries = new Map();

  return async function runOnce(message, operation) {
    if (typeof operation !== 'function') throw new TypeError('operation precisa ser uma função.');

    const chat = String(message?.key?.remoteJid || '').trim();
    const id = String(message?.key?.id || '').trim();
    if (!chat || !id) return operation();

    const key = chat + '\u0000' + id;
    const now = Date.now();
    const existing = entries.get(key);
    if (existing && (existing.expiresAt === Infinity || existing.expiresAt > now)) {
      return existing.promise;
    }
    if (existing) entries.delete(key);

    const entry = { promise: null, expiresAt: Infinity };
    const promise = Promise.resolve()
      .then(operation)
      .then(result => {
        entry.expiresAt = Date.now() + ttlMs;
        return result;
      })
      .catch(error => {
        if (entries.get(key) === entry) entries.delete(key);
        throw error;
      });
    entry.promise = promise;
    entries.set(key, entry);

    if (entries.size > maxEntries || entries.size % 256 === 0) {
      const cleanupAt = Date.now();
      for (const [entryKey, cached] of entries) {
        if (cached.expiresAt !== Infinity && cached.expiresAt <= cleanupAt) {
          entries.delete(entryKey);
        }
        if (entries.size > maxEntries) entries.delete(entries.keys().next().value);
        if (entries.size <= maxEntries && entries.size % 256 !== 0) break;
      }
    }

    return promise;
  };
}

module.exports = {
  createMessageProcessingMemo,
  DEFAULT_TTL_MS,
  DEFAULT_MAX_ENTRIES,
};
