'use strict';

const { CATALOGO_ESPECIES } = require('./catalogo');

const TECNICA_BASICA = Object.freeze({
  moveId: 'tc_impacto_basico',
  name: 'Impacto Básico',
  affinity: 'Neutra',
  type: 'BASIC',
  description: 'Ação ofensiva simples, disponível desde o primeiro nível.',
  speciesId: null,
  unlockLevel: 1,
});

const TECNICAS_ASSINATURA = Object.freeze(CATALOGO_ESPECIES.map(especie =>
  Object.freeze({
    moveId: especie.signatureAbility.abilityId,
    name: especie.signatureAbility.name,
    affinity: especie.affinity,
    type: 'SIGNATURE',
    description: especie.signatureAbility.concept,
    speciesId: especie.speciesId,
    unlockLevel: 1,
  })
));

const CATALOGO_TECNICAS = Object.freeze([
  TECNICA_BASICA,
  ...TECNICAS_ASSINATURA,
]);

function obterTecnicaPorId(moveId) {
  return CATALOGO_TECNICAS.find(tecnica => tecnica.moveId === moveId) || null;
}

function obterTecnicasDaEspecie(speciesId) {
  return CATALOGO_TECNICAS.filter(tecnica =>
    tecnica.speciesId === null || tecnica.speciesId === speciesId
  );
}

function validarCatalogoTecnicas() {
  const ids = CATALOGO_TECNICAS.map(tecnica => tecnica.moveId);
  const erros = [];
  if (new Set(ids).size !== ids.length) erros.push('Existem IDs de técnica duplicados.');
  if (TECNICAS_ASSINATURA.length !== CATALOGO_ESPECIES.length) {
    erros.push('Cada espécie precisa de uma técnica-assinatura.');
  }
  for (const tecnica of CATALOGO_TECNICAS) {
    if (!/^[a-z0-9_]+$/u.test(tecnica.moveId) || !tecnica.name || !tecnica.description) {
      erros.push('Técnica incompleta: ' + String(tecnica.moveId));
    }
  }
  return { valido: erros.length === 0, erros };
}

module.exports = {
  TECNICA_BASICA,
  TECNICAS_ASSINATURA,
  CATALOGO_TECNICAS,
  obterTecnicaPorId,
  obterTecnicasDaEspecie,
  validarCatalogoTecnicas,
};
