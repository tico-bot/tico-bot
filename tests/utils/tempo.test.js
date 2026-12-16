'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { formatarHora, TZ } = require('../../src/utils/tempo');
const { _helpers: menuPrincipal } = require('../../src/handlers/menus/principal');

test('formatarHora mantém hora e minuto quando segundos são solicitados', () => {
  const instante = new Date('2026-12-12T15:04:05.000Z');

  assert.equal(TZ, 'America/Sao_Paulo');
  assert.equal(formatarHora(instante, { second: '2-digit' }), '12:04:05');
});

test('/menu apresenta hora completa no resumo principal', () => {
  const instante = new Date('2026-12-12T15:04:05.000Z');
  const resumo = menuPrincipal.obterResumoMenu({ user: { id: 'tico-test' } }, instante);

  assert.match(resumo, /🕒 Hora: 12:04:05/u);
  assert.match(resumo, /📅 Data: 12\/12\/2026/u);
});
