'use strict';

const CACHE_TTL_MS = 3000;
const cache = new Map();

function normalizarIdentidades(identidades = []) {
  return [...new Set(
    identidades
      .filter(value => typeof value === 'string')
      .map(value => value.trim().toLowerCase())
      .filter(value => value.length > 0 && value.length <= 200 && value.includes('@'))
  )].sort();
}

async function isBotNumberBlocked(Usuario, identidades = []) {
  const ids = normalizarIdentidades(identidades);
  if (!ids.length) return false;

  const key = ids.join('|');
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.blocked;

  try {
    const usuario = await Usuario.findOne({
      idWhatsApp: { $in: ids },
      botBloqueado: true,
    }).select('idWhatsApp').lean();
    const blocked = Boolean(usuario);
    cache.set(key, { blocked, expiresAt: Date.now() + CACHE_TTL_MS });
    return blocked;
  } catch (error) {
    cache.delete(key);
    throw error;
  }
}

function clearBotAccessCache() {
  cache.clear();
}

module.exports = { isBotNumberBlocked, clearBotAccessCache };
