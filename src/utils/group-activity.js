'use strict';

const SEPARATOR = '|';

function createGroupCounterKey(groupJid, userJid) {
  if (typeof groupJid !== 'string' || !groupJid.endsWith('@g.us')) return null;
  if (typeof userJid !== 'string' || !userJid.trim()) return null;
  return `${groupJid}${SEPARATOR}${userJid}`;
}

function incrementGroupCounter(map, groupJid, userJid) {
  const key = createGroupCounterKey(groupJid, userJid);
  if (!key || !map || typeof map.get !== 'function' || typeof map.set !== 'function') return 0;
  const current = Number(map.get(key));
  const next = (Number.isFinite(current) && current > 0 ? current : 0) + 1;
  map.set(key, next);
  return next;
}

function countGroupCounter(map, groupJid, identities, normalizeJid) {
  if (!map || typeof map.entries !== 'function' || typeof groupJid !== 'string') return 0;
  const targets = new Set();
  for (const id of identities || []) {
    if (typeof id !== 'string' || !id) continue;
    targets.add(id);
    const normalized = typeof normalizeJid === 'function' ? normalizeJid(id) : id;
    if (normalized) targets.add(normalized);
  }

  let total = 0;
  for (const [key, rawValue] of map.entries()) {
    if (typeof key !== 'string') continue;
    const separatorAt = key.indexOf(SEPARATOR);
    if (separatorAt < 0 || key.slice(0, separatorAt) !== groupJid) continue;
    const storedJid = key.slice(separatorAt + 1);
    const normalized = typeof normalizeJid === 'function' ? normalizeJid(storedJid) : storedJid;
    if (!targets.has(storedJid) && (!normalized || !targets.has(normalized))) continue;
    const value = Number(rawValue);
    if (Number.isFinite(value) && value > 0) total += value;
  }
  return total;
}

function listGroupCounters(map, groupJid, normalizeJid) {
  const byUser = new Map();
  if (!map || typeof map.entries !== 'function' || typeof groupJid !== 'string') return [];
  for (const [key, rawValue] of map.entries()) {
    if (typeof key !== 'string') continue;
    const separatorAt = key.indexOf(SEPARATOR);
    if (separatorAt < 0 || key.slice(0, separatorAt) !== groupJid) continue;
    const storedJid = key.slice(separatorAt + 1);
    const userKey = typeof normalizeJid === 'function' ? (normalizeJid(storedJid) || storedJid) : storedJid;
    const value = Number(rawValue);
    if (!Number.isFinite(value) || value <= 0) continue;
    byUser.set(userKey, (byUser.get(userKey) || 0) + value);
  }
  return [...byUser.entries()];
}

/**
 * Combina contadores PN/LID somente quando existe um vínculo oficial e não
 * ambíguo fornecido pelo resolvedor de identidade do WhatsApp.
 *
 * As entradas devem vir de listGroupCounters: assim, a agregação nunca cruza
 * os limites do grupo consultado.
 */
function agruparContadoresPorIdentidade(entradas = [], mapeamentos = []) {
  const lidsPorPn = new Map();
  const pnsPorLid = new Map();
  for (const mapping of Array.isArray(mapeamentos) ? mapeamentos : []) {
    const lid = typeof mapping?.lid === 'string' ? mapping.lid : '';
    const pn = typeof mapping?.pn === 'string' ? mapping.pn : '';
    if (!lid.endsWith('@lid') || !pn.endsWith('@s.whatsapp.net')) continue;

    if (!lidsPorPn.has(pn)) lidsPorPn.set(pn, new Set());
    if (!pnsPorLid.has(lid)) pnsPorLid.set(lid, new Set());
    lidsPorPn.get(pn).add(lid);
    pnsPorLid.get(lid).add(pn);
  }

  // Se houver conflito, não juntamos identidades potencialmente diferentes.
  const lidParaPn = new Map();
  for (const [lid, pns] of pnsPorLid.entries()) {
    if (pns.size !== 1) continue;
    const pn = [...pns][0];
    if (lidsPorPn.get(pn)?.size === 1) lidParaPn.set(lid, pn);
  }

  const porIdentidade = new Map();
  for (const entrada of Array.isArray(entradas) ? entradas : []) {
    if (!Array.isArray(entrada) || entrada.length < 2) continue;
    const [rawJid, rawCount] = entrada;
    if (typeof rawJid !== 'string' || !rawJid) continue;
    const count = Number(rawCount);
    if (!Number.isFinite(count) || count <= 0) continue;

    const identidade = lidParaPn.get(rawJid) || rawJid;
    porIdentidade.set(identidade, (porIdentidade.get(identidade) || 0) + count);
  }

  return [...porIdentidade.entries()];
}

module.exports = {
  createGroupCounterKey,
  incrementGroupCounter,
  countGroupCounter,
  listGroupCounters,
  agruparContadoresPorIdentidade,
};
