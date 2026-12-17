'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CATALOGO_ESPECIES,
  obterEspeciePorId,
  CATALOGO_TECNICAS,
  obterTecnicaPorId,
  obterTecnicasDaEspecie,
  validarCatalogoTecnicas,
  TECNICA_BASICA,
} = require('../../../src/config/tico-creatures');

test('catálogo estático tem uma técnica básica e uma assinatura por espécie', () => {
  assert.equal(CATALOGO_TECNICAS.length, CATALOGO_ESPECIES.length + 1);
  assert.equal(validarCatalogoTecnicas().valido, true);
  assert.ok(obterTecnicaPorId(TECNICA_BASICA.moveId));
  for (const especie of CATALOGO_ESPECIES) {
    const tecnicas = obterTecnicasDaEspecie(especie.speciesId);
    assert.equal(tecnicas.length, 2);
    assert.ok(tecnicas.some(item => item.moveId === especie.signatureAbility.abilityId));
  }
});

test('cada técnica-assinatura está associada apenas à sua espécie', () => {
  const cendril = obterEspeciePorId('tc_chama_cendril');
  const tecnica = obterTecnicaPorId(cendril.signatureAbility.abilityId);
  assert.equal(tecnica.speciesId, cendril.speciesId);
  assert.equal(tecnica.type, 'SIGNATURE');
});
