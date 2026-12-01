'use strict';

const crypto = require('node:crypto');

const DEFAULT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 30_000;

function criarDeduplicadorMensagens({
  registros = {},
  ttlMs = DEFAULT_TTL_MS,
  maxEntries = DEFAULT_MAX_ENTRIES,
  now = Date.now,
} = {}) {
  const ttlSeguro = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : DEFAULT_TTL_MS;
  const limiteSeguro = Number.isInteger(maxEntries) && maxEntries > 0
    ? maxEntries
    : DEFAULT_MAX_ENTRIES;
  const vistos = new Map();
  const lerAgora = () => {
    const valor = Number(now());
    return Number.isFinite(valor) ? valor : Date.now();
  };
  const timestampAtual = lerAgora();

  const entradas = registros instanceof Map
    ? [...registros.entries()]
    : Object.entries(registros && typeof registros === 'object' ? registros : {});

  for (const [hash, timestampRaw] of entradas) {
    const timestamp = Number(timestampRaw);
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash)) continue;
    if (!Number.isFinite(timestamp) || timestampAtual - timestamp >= ttlSeguro) continue;
    vistos.set(hash, timestamp);
  }

  while (vistos.size > limiteSeguro) {
    vistos.delete(vistos.keys().next().value);
  }

  function registrar(chaveEvento) {
    if (typeof chaveEvento !== 'string' || !chaveEvento.trim()) return false;

    const agora = lerAgora();
    for (const [hash, timestamp] of vistos) {
      if (!Number.isFinite(timestamp) || agora - timestamp >= ttlSeguro) {
        vistos.delete(hash);
      } else {
        // A ordem do Map acompanha a chegada dos eventos; o primeiro válido
        // encerra a limpeza, mantendo o custo médio baixo em grupos movimentados.
        break;
      }
    }

    const hash = crypto.createHash('sha256').update(chaveEvento).digest('hex');
    if (vistos.has(hash)) return false;

    vistos.set(hash, agora);
    while (vistos.size > limiteSeguro) {
      vistos.delete(vistos.keys().next().value);
    }
    return true;
  }

  function exportar() {
    return Object.fromEntries(vistos.entries());
  }

  return { registrar, exportar, vistos };
}

module.exports = {
  criarDeduplicadorMensagens,
  DEFAULT_TTL_MS,
  DEFAULT_MAX_ENTRIES,
};
