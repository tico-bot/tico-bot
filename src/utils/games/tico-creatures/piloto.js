'use strict';

const CHECKLIST_PILOTO = Object.freeze([
  'designApproved',
  'isolatedMongoValidated',
  'indexesValidated',
  'flagsDefaultOff',
  'identityAndOwnershipValidated',
  'ledgerRecoveryValidated',
  'legacyRegressionPassed',
  'backupConfirmed',
  'rollbackRehearsed',
  'metricsAndThresholdsApproved',
  'pilotAdminsInformed',
  'textFallbackValidated',
]);

const INCIDENTES_CRITICOS = Object.freeze([
  'ownerGroupMismatch',
  'duplicateRewards',
  'lostState',
  'unauthorizedCollectionAccess',
  'legacyRegression',
  'disableFailure',
  'unbudgetedBalanceGrowth',
]);

const METRICAS_OPERACIONAIS = Object.freeze([
  'pendingRewards',
  'stuckBattles',
  'battleTimeouts',
  'operationLatencyMsP95',
  'cardDeliveryFailures',
  'validationErrors',
  'enabledGroups',
]);

const LIMITES_EXIGIDOS = Object.freeze({
  pendingRewards: 'maxPendingRewards',
  stuckBattles: 'maxStuckBattles',
  battleTimeouts: 'maxBattleTimeouts',
  operationLatencyMsP95: 'maxOperationLatencyMsP95',
  cardDeliveryFailures: 'maxCardDeliveryFailures',
  validationErrors: 'maxValidationErrors',
  enabledGroups: 'maxEnabledGroups',
});

function avaliarProntidaoPiloto(checks = {}) {
  const aprovados = CHECKLIST_PILOTO.filter(id => checks[id] === true);
  const pendentes = CHECKLIST_PILOTO.filter(id => checks[id] !== true);
  return {
    ready: pendentes.length === 0,
    passedCount: aprovados.length,
    totalCount: CHECKLIST_PILOTO.length,
    scorePercent: Math.round((aprovados.length / CHECKLIST_PILOTO.length) * 100),
    approved: aprovados,
    pending: pendentes,
  };
}

function lerContagem(metrics, key, invalidMetrics, missingMetrics) {
  if (!Object.prototype.hasOwnProperty.call(metrics, key)) {
    missingMetrics.push(key);
    return 0;
  }
  const value = metrics[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    invalidMetrics.push(key);
    return 0;
  }
  return value;
}

function avaliarIndicadoresPiloto(metrics = {}, limits = {}) {
  const missingMetrics = [];
  const invalidMetrics = [];
  const missingLimits = [];
  const exceededLimits = [];
  const criticalIncidents = [];

  for (const key of INCIDENTES_CRITICOS) {
    const count = lerContagem(metrics, key, invalidMetrics, missingMetrics);
    if (count > 0) criticalIncidents.push({ key, count });
  }

  for (const [metric, limitKey] of Object.entries(LIMITES_EXIGIDOS)) {
    const value = lerContagem(metrics, metric, invalidMetrics, missingMetrics);
    if (!Object.prototype.hasOwnProperty.call(limits, limitKey)) {
      missingLimits.push(limitKey);
      continue;
    }

    const limit = limits[limitKey];
    if (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 0) {
      invalidMetrics.push(limitKey);
      continue;
    }
    if (value > limit) exceededLimits.push({ metric, value, limit });
  }

  let status = 'HEALTHY';
  if (criticalIncidents.length || exceededLimits.length) status = 'PAUSE';
  else if (missingMetrics.length || invalidMetrics.length || missingLimits.length) status = 'BLOCKED';

  return {
    status,
    shouldPause: status === 'PAUSE',
    expansionAllowed: status === 'HEALTHY',
    criticalIncidents,
    exceededLimits,
    missingMetrics,
    invalidMetrics,
    missingLimits,
  };
}

module.exports = {
  CHECKLIST_PILOTO,
  INCIDENTES_CRITICOS,
  METRICAS_OPERACIONAIS,
  avaliarProntidaoPiloto,
  avaliarIndicadoresPiloto,
};
