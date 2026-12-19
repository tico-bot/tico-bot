'use strict';

const { TICO_VIP_COMUNIDADE } = require('../../config/tico-vip-comunidade');

const CODIGOS_ERRO = Object.freeze({
  INVALID_GROUP: 'GRUPO_INVALIDO',
  DUPLICATE_GROUP: 'GRUPO_JA_VINCULADO',
  INVALID_GROUP_LIST: 'LISTA_DE_GRUPOS_INVALIDA',
  MAX_GROUPS: 'LIMITE_DE_GRUPOS_ATINGIDO',
  INACTIVE_SUBSCRIPTION: 'ASSINATURA_INATIVA',
  GROUP_NOT_LINKED: 'GRUPO_NAO_VINCULADO',
});

function normalizarGroupId(groupId) {
  if (typeof groupId !== 'string') return null;
  const normalized = groupId.trim();
  return normalized.endsWith('@g.us') && !/\s/u.test(normalized) ? normalized : null;
}

function validarGruposVinculados(groups, maxGroups = TICO_VIP_COMUNIDADE.maxGroups) {
  if (!Array.isArray(groups)) {
    return { valid: false, code: CODIGOS_ERRO.INVALID_GROUP_LIST, groupIds: [] };
  }

  const groupIds = [];
  const seen = new Set();
  for (const item of groups) {
    const rawGroupId = typeof item === 'string' ? item : item?.groupId;
    const groupId = normalizarGroupId(rawGroupId);
    if (!groupId) return { valid: false, code: CODIGOS_ERRO.INVALID_GROUP, groupIds: [] };
    if (seen.has(groupId)) return { valid: false, code: CODIGOS_ERRO.DUPLICATE_GROUP, groupIds: [] };
    seen.add(groupId);
    groupIds.push(groupId);
  }

  if (!Number.isInteger(maxGroups) || maxGroups < 1 || groupIds.length > maxGroups) {
    return { valid: false, code: CODIGOS_ERRO.MAX_GROUPS, groupIds: [] };
  }
  return { valid: true, code: null, groupIds };
}

function assinaturaComunidadeAtiva(subscription, now = new Date()) {
  if (!subscription || subscription.status !== 'active') return false;
  const expiresAt = new Date(subscription.expiresAt);
  const currentTime = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return Number.isFinite(expiresAt.getTime()) &&
    Number.isFinite(currentTime) &&
    expiresAt.getTime() > currentTime;
}

function podeVincularGrupo(subscription, groupId, now = new Date()) {
  if (!assinaturaComunidadeAtiva(subscription, now)) {
    return { allowed: false, code: CODIGOS_ERRO.INACTIVE_SUBSCRIPTION, groupIds: [] };
  }

  const normalizedGroupId = normalizarGroupId(groupId);
  if (!normalizedGroupId) {
    return { allowed: false, code: CODIGOS_ERRO.INVALID_GROUP, groupIds: [] };
  }

  const current = validarGruposVinculados(subscription.groups || []);
  if (!current.valid) {
    return { allowed: false, code: current.code || CODIGOS_ERRO.INVALID_GROUP_LIST, groupIds: [] };
  }
  if (current.groupIds.includes(normalizedGroupId)) {
    return { allowed: false, code: CODIGOS_ERRO.DUPLICATE_GROUP, groupIds: current.groupIds };
  }
  if (current.groupIds.length >= TICO_VIP_COMUNIDADE.maxGroups) {
    return { allowed: false, code: CODIGOS_ERRO.MAX_GROUPS, groupIds: current.groupIds };
  }

  return {
    allowed: true,
    code: null,
    groupIds: [...current.groupIds, normalizedGroupId],
  };
}

function podeDesvincularGrupo(subscription, groupId, now = new Date()) {
  if (!assinaturaComunidadeAtiva(subscription, now)) {
    return { allowed: false, code: CODIGOS_ERRO.INACTIVE_SUBSCRIPTION, groupIds: [] };
  }

  const normalizedGroupId = normalizarGroupId(groupId);
  if (!normalizedGroupId) {
    return { allowed: false, code: CODIGOS_ERRO.INVALID_GROUP, groupIds: [] };
  }

  const current = validarGruposVinculados(subscription.groups || []);
  if (!current.valid) {
    return { allowed: false, code: current.code || CODIGOS_ERRO.INVALID_GROUP_LIST, groupIds: [] };
  }
  if (!current.groupIds.includes(normalizedGroupId)) {
    return { allowed: false, code: CODIGOS_ERRO.GROUP_NOT_LINKED, groupIds: current.groupIds };
  }

  return {
    allowed: true,
    code: null,
    groupIds: current.groupIds.filter(id => id !== normalizedGroupId),
  };
}

module.exports = {
  CODIGOS_ERRO,
  normalizarGroupId,
  validarGruposVinculados,
  assinaturaComunidadeAtiva,
  podeVincularGrupo,
  podeDesvincularGrupo,
};
