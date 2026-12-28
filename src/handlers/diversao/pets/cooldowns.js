'use strict';

// Mapa de cooldowns isolado
const _cooldownMap = new Map();

/**
 * Verifica cooldown de um comando para um usuário.
 * @param {string} userId
 * @param {string} cmd
 * @param {number} ms — duração do cooldown em milissegundos
 * @returns {number} 0 se liberado, ou ms restantes se ainda em cooldown
 */
function checkCooldown(userId, cmd, ms) {
  const key  = `${userId}:${cmd}`;
  const last = _cooldownMap.get(key) ?? 0;
  const diff = Date.now() - last;
  if (diff < ms) return ms - diff;

  // Limpeza de entradas velhas (> 2h) se o Map crescer muito
  if (_cooldownMap.size > 500) {
    const agora = Date.now();
    for (const [k, ts] of _cooldownMap.entries()) {
      if (agora - ts > 2 * 60 * 60 * 1000) _cooldownMap.delete(k);
    }
  }

  _cooldownMap.set(key, Date.now());
  return 0;
}

/**
 * Remove o cooldown de um usuário para um comando (útil em rollbacks).
 * @param {string} userId
 * @param {string} cmd
 */
function clearCooldown(userId, cmd) {
  _cooldownMap.delete(`${userId}:${cmd}`);
}

/**
 * Formata milissegundos em string legível.
 * Ex: 90min → "1h 30min" | 75s → "1min 15s"
 * @param {number} ms
 * @returns {string}
 */
function formatarTempo(ms) {
  if (ms <= 0) return '0s';
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1_000);
  if (h > 0) return `${h}h ${m}min`;
  if (m > 0) return `${m}min ${s}s`;
  return `${s}s`;
}

module.exports = { _cooldownMap, checkCooldown, clearCooldown, formatarTempo };
