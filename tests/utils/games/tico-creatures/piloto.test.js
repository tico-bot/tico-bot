'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CHECKLIST_PILOTO,
  INCIDENTES_CRITICOS,
  METRICAS_OPERACIONAIS,
  avaliarProntidaoPiloto,
  avaliarIndicadoresPiloto,
} = require('../../../../src/utils/games/tico-creatures/piloto');

function criarMetricasBase() {
  return Object.fromEntries([
    ...INCIDENTES_CRITICOS,
    ...METRICAS_OPERACIONAIS,
  ].map(key => [key, 0]));
}

function criarLimitesBase() {
  return {
    maxPendingRewards: 0,
    maxStuckBattles: 0,
    maxBattleTimeouts: 10,
    maxOperationLatencyMsP95: 1500,
    maxCardDeliveryFailures: 0,
    maxValidationErrors: 10,
    maxEnabledGroups: 1,
  };
}

test('prontidão exige todos os portões documentados', () => {
  const vazio = avaliarProntidaoPiloto({});
  const completo = avaliarProntidaoPiloto(
    Object.fromEntries(CHECKLIST_PILOTO.map(key => [key, true]))
  );
  assert.equal(vazio.ready, false);
  assert.equal(vazio.passedCount, 0);
  assert.equal(vazio.pending.length, CHECKLIST_PILOTO.length);
  assert.equal(completo.ready, true);
  assert.equal(completo.scorePercent, 100);
});

test('métricas completas e dentro dos limites permitem expansão', () => {
  const resultado = avaliarIndicadoresPiloto(criarMetricasBase(), criarLimitesBase());
  assert.equal(resultado.status, 'HEALTHY');
  assert.equal(resultado.expansionAllowed, true);
  assert.deepEqual(resultado.criticalIncidents, []);
});

test('qualquer incidente de integridade exige pausa imediata', () => {
  const metrics = { ...criarMetricasBase(), duplicateRewards: 1 };
  const resultado = avaliarIndicadoresPiloto(metrics, criarLimitesBase());
  assert.equal(resultado.status, 'PAUSE');
  assert.equal(resultado.shouldPause, true);
  assert.equal(resultado.expansionAllowed, false);
  assert.equal(resultado.criticalIncidents[0].key, 'duplicateRewards');
});

test('exceder um limite aprovado bloqueia a expansão e pede pausa', () => {
  const metrics = { ...criarMetricasBase(), enabledGroups: 2 };
  const resultado = avaliarIndicadoresPiloto(metrics, criarLimitesBase());
  assert.equal(resultado.status, 'PAUSE');
  assert.equal(resultado.exceededLimits[0].metric, 'enabledGroups');
});

test('sem métricas ou limites aprovados o resultado fica bloqueado', () => {
  const resultado = avaliarIndicadoresPiloto({}, {});
  assert.equal(resultado.status, 'BLOCKED');
  assert.equal(resultado.expansionAllowed, false);
  assert.ok(resultado.missingMetrics.length > 0);
  assert.ok(resultado.missingLimits.length > 0);
});

test('valores negativos ou não numéricos são inválidos', () => {
  const metrics = { ...criarMetricasBase(), cardDeliveryFailures: -1 };
  const limits = { ...criarLimitesBase(), maxValidationErrors: 'muitos' };
  const resultado = avaliarIndicadoresPiloto(metrics, limits);
  assert.equal(resultado.status, 'BLOCKED');
  assert.equal(resultado.expansionAllowed, false);
  assert.ok(resultado.invalidMetrics.includes('cardDeliveryFailures'));
  assert.ok(resultado.invalidMetrics.includes('maxValidationErrors'));
});
