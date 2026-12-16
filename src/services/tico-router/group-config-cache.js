'use strict';

const { createAsyncTtlCache } = require('../tico-cache');

const GRUPO_CONFIG_TTL = 60_000;

function createGroupConfigCache({
  loadGroupConfig = jid => {
    const GrupoConfig = require('../../models/GrupoConfig');
    return GrupoConfig.findOne({ idGrupo: jid }).lean();
  },
  ttlMs = GRUPO_CONFIG_TTL,
  now,
} = {}) {
  if (typeof loadGroupConfig !== 'function') {
    throw new TypeError('Tico Router exige uma função para carregar a configuração do grupo.');
  }

  const cache = createAsyncTtlCache({
    ttlMs,
    ...(typeof now === 'function' ? { now } : {}),
  });

  async function getCachedGrupoConfig(jid) {
    return cache.getOrLoad(jid, () => loadGroupConfig(jid));
  }

  function invalidateGrupoConfigCache(jid) {
    if (jid) return cache.invalidate(jid);
    return cache.clear();
  }

  return { getCachedGrupoConfig, invalidateGrupoConfigCache };
}

const defaultCache = createGroupConfigCache();

module.exports = {
  GRUPO_CONFIG_TTL,
  createGroupConfigCache,
  getCachedGrupoConfig: defaultCache.getCachedGrupoConfig,
  invalidateGrupoConfigCache: defaultCache.invalidateGrupoConfigCache,
};
