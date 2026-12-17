'use strict';

const { isIncludedVipGroup } = require('../config/tico-vip-groups');

const CACHE_TTL_MS = 10_000;
const ERROR_CACHE_TTL_MS = 3_000;
const MAX_CACHE_ENTRIES = 500;
const groupAccessCache = new Map();

function storeCache(groupId, status, now, expiresAt = null, ttl = CACHE_TTL_MS) {
  if (groupAccessCache.size >= MAX_CACHE_ENTRIES) {
    for (const [key, entry] of groupAccessCache) {
      if (entry.cacheUntil <= now) groupAccessCache.delete(key);
    }
    if (groupAccessCache.size >= MAX_CACHE_ENTRIES) {
      groupAccessCache.delete(groupAccessCache.keys().next().value);
    }
  }

  const cacheUntil = expiresAt
    ? Math.min(now + ttl, expiresAt)
    : now + ttl;
  groupAccessCache.set(groupId, { status, cacheUntil });
}

async function getGroupAccessStatus(groupId, options = {}) {
  const nowDate = options.now instanceof Date ? options.now : new Date();
  const now = nowDate.getTime();

  if (typeof groupId !== 'string' || !groupId.endsWith('@g.us')) return 'unavailable';
  if (isIncludedVipGroup(groupId)) return 'full';

  if (!options.Subscription && options.skipCache !== true) {
    const cached = groupAccessCache.get(groupId);
    if (cached && cached.cacheUntil > now) return cached.status;
  }

  try {
    const Subscription = options.Subscription || require('../models/billing/TicoBilling').Subscription;
    if (!Subscription || typeof Subscription.findOne !== 'function') return 'unavailable';

    let query = Subscription.findOne({
      groupId,
      status: 'active',
      expiresAt: { $gt: nowDate },
    });
    if (query && typeof query.lean === 'function') query = query.lean();
    const subscription = await query;

    const expiresAt = subscription ? new Date(subscription.expiresAt).getTime() : NaN;
    const active = Boolean(
      subscription &&
      ['basic', 'support'].includes(subscription.plan) &&
      subscription.status === 'active' &&
      Number.isFinite(expiresAt) &&
      expiresAt > now
    );
    const status = active ? 'full' : 'limited';

    if (!options.Subscription && options.skipCache !== true) {
      storeCache(groupId, status, now, active ? expiresAt : null);
    }
    return status;
  } catch (error) {
    if (!options.Subscription && options.skipCache !== true) {
      storeCache(groupId, 'unavailable', now, null, ERROR_CACHE_TTL_MS);
    }
    console.error('[TicoAccess] Não foi possível verificar a assinatura do grupo:', error?.message || error);
    return 'unavailable';
  }
}

function invalidateGroupAccessCache(groupId) {
  if (groupId) groupAccessCache.delete(groupId);
  else groupAccessCache.clear();
}

function buildLimitedGroupAccessNotice(prefix = '!') {
  const commandPrefix = String(prefix || '!').trim() || '!';
  return [
    '⚠️ MODO GRÁTIS',
    '',
    'Este grupo utiliza o acesso gratuito do Tico.',
    '',
    'COMANDOS LIBERADOS',
    commandPrefix + 'sa — Figurinha em áudio.',
    commandPrefix + 's — Figurinha.',
    '',
    'Os demais comandos estão disponíveis somente nos planos pagos.',
    '',
    'QUER LIBERAR TODOS OS RECURSOS?',
    'Conheça nossos planos e escolha o ideal para seu grupo.',
    'Para consultar valores, envie *!planos* no privado do Tico.',
  ].join('\n');
}

module.exports = {
  getGroupAccessStatus,
  invalidateGroupAccessCache,
  buildLimitedGroupAccessNotice,
};
