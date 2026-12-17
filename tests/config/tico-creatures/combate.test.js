'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CATALOGO_TECNICAS,
  prepararTecnicasDeCombate,
  validarCatalogoCombate,
} = require('../../../src/config/tico-creatures');

test('todas as técnicas iniciais têm parâmetros preliminares de combate', () => {
  assert.equal(validarCatalogoCombate().valido, true);
  assert.equal(CATALOGO_TECNICAS.length, 13);
});

test('o catálogo cobre técnicas ofensivas, defesa, controlo e suporte', () => {
  const ids = CATALOGO_TECNICAS.map(item => item.moveId);
  const tecnicas = prepararTecnicasDeCombate(ids);
  assert.equal(tecnicas.length, 13);
  assert.ok(tecnicas.some(item => item.category === 'OFFENSIVE'));
  assert.ok(tecnicas.some(item => item.category === 'DEFENSE'));
  assert.ok(tecnicas.some(item => item.category === 'CONTROL'));
  assert.ok(tecnicas.some(item => item.category === 'SUPPORT'));
});

test('os valores retornados são cópias de parâmetros estáticos congelados', () => {
  const tecnica = prepararTecnicasDeCombate(['tc_impacto_basico'])[0];
  assert.equal(tecnica.power, 20);
  assert.equal(tecnica.category, 'OFFENSIVE');
  assert.equal(Object.isFrozen(tecnica), true);
});
