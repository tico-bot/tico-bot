'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  CODIGOS_ERRO,
  assinaturaComunidadeAtiva,
  podeDesvincularGrupo,
  podeVincularGrupo,
  validarGruposVinculados,
} = require('../../../src/services/tico-vip-comunidade/politica');

const now = new Date('2026-12-18T12:00:00.000Z');
const groupA = '120363000000000001@g.us';
const groupB = '120363000000000002@g.us';
const groupC = '120363000000000003@g.us';

test('valida uma lista com até dois grupos distintos', () => {
  assert.deepEqual(validarGruposVinculados([groupA, { groupId: groupB }]), {
    valid: true,
    code: null,
    groupIds: [groupA, groupB],
  });
});

test('rejeita identificadores inválidos, duplicados e mais de dois grupos', () => {
  assert.equal(validarGruposVinculados(['grupo-invalido']).code, CODIGOS_ERRO.INVALID_GROUP);
  assert.equal(validarGruposVinculados([groupA, groupA]).code, CODIGOS_ERRO.DUPLICATE_GROUP);
  assert.equal(validarGruposVinculados([groupA, groupB, groupC]).code, CODIGOS_ERRO.MAX_GROUPS);
});

test('considera a assinatura ativa apenas antes do vencimento', () => {
  assert.equal(assinaturaComunidadeAtiva({ status: 'active', expiresAt: new Date('2026-12-19T00:00:00Z') }, now), true);
  assert.equal(assinaturaComunidadeAtiva({ status: 'active', expiresAt: now }, now), false);
  assert.equal(assinaturaComunidadeAtiva({ status: 'expired', expiresAt: new Date('2027-01-01T00:00:00Z') }, now), false);
});

test('permite vincular um segundo grupo, mas bloqueia duplicidade e excedente', () => {
  const subscription = {
    status: 'active',
    expiresAt: new Date('2027-01-18T00:00:00Z'),
    groups: [{ groupId: groupA }],
  };
  assert.deepEqual(podeVincularGrupo(subscription, groupB, now), {
    allowed: true,
    code: null,
    groupIds: [groupA, groupB],
  });
  assert.equal(podeVincularGrupo(subscription, groupA, now).code, CODIGOS_ERRO.DUPLICATE_GROUP);
  assert.equal(podeVincularGrupo({ ...subscription, groups: [{ groupId: groupA }, { groupId: groupB }] }, groupC, now).code, CODIGOS_ERRO.MAX_GROUPS);
});

test('não permite vincular grupos a uma assinatura vencida ou inválida', () => {
  const subscription = { status: 'active', expiresAt: new Date('2026-12-17T00:00:00Z'), groups: [] };
  assert.equal(podeVincularGrupo(subscription, groupA, now).code, CODIGOS_ERRO.INACTIVE_SUBSCRIPTION);
  assert.equal(podeVincularGrupo(null, groupA, now).code, CODIGOS_ERRO.INACTIVE_SUBSCRIPTION);
});

test('permite desvincular somente um grupo que pertença à comunidade ativa', () => {
  const subscription = {
    status: 'active',
    expiresAt: new Date('2027-01-18T00:00:00Z'),
    groups: [{ groupId: groupA }, { groupId: groupB }],
  };
  assert.deepEqual(podeDesvincularGrupo(subscription, groupA, now), {
    allowed: true,
    code: null,
    groupIds: [groupB],
  });
  assert.equal(podeDesvincularGrupo(subscription, groupC, now).code, CODIGOS_ERRO.GROUP_NOT_LINKED);
});
