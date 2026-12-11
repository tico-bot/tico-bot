'use strict';

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 20_000;

/**
 * Evita que a mesma mensagem seja executada duas vezes quando o WhatsApp
 * entrega o mesmo ID por notify/append ou repete um lote durante a reconexão.
 */
function createMessageUpsertDeduper({
  ttlMs = DEFAULT_TTL_MS,
  maxEntries = DEFAULT_MAX_ENTRIES,
} = {}) {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new TypeError('ttlMs inválido.');
  if (!Number.isInteger(maxEntries) || maxEntries < 1) throw new TypeError('maxEntries inválido.');

  const processadas = new Map();

  return function isDuplicateMessage(message, now = Date.now()) {
    const key = message?.key;
    const id = typeof key?.id === 'string' ? key.id.trim() : '';
    const chat = typeof key?.remoteJid === 'string' ? key.remoteJid.trim() : '';
    if (!id || !chat) return false;

    const identity = [chat, key?.participant || key?.participantAlt || '', id].join('|');
    const previousAt = processadas.get(identity);
    if (Number.isFinite(previousAt) && now - previousAt <= ttlMs) return true;

    processadas.delete(identity);
    processadas.set(identity, now);

    // Limpeza amortizada para evitar percorrer o Map a cada mensagem.
    if (processadas.size > maxEntries || processadas.size % 256 === 0) {
      for (const [entry, timestamp] of processadas) {
        if (now - timestamp > ttlMs || processadas.size > maxEntries) {
          processadas.delete(entry);
        }
        if (processadas.size <= maxEntries) break;
      }
    }

    return false;
  };
}

module.exports = {
  createMessageUpsertDeduper,
  DEFAULT_TTL_MS,
  DEFAULT_MAX_ENTRIES,
};
