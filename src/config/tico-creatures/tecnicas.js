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

const TECNICAS_DESENVOLVIMENTO = Object.freeze([
  {moveId:'tc_escudo_sereno',name:'Escudo Sereno',affinity:'Neutra',type:'DEVELOPMENT',description:'Protege durante o turno.',speciesId:null,unlockLevel:10},
  {moveId:'tc_onda_impulso',name:'Onda de Impulso',affinity:'Neutra',type:'DEVELOPMENT',description:'Reduz o ritmo do adversário.',speciesId:null,unlockLevel:25},
  {moveId:'tc_respiro_vital',name:'Respiro Vital',affinity:'Neutra',type:'DEVELOPMENT',description:'Recupera parte do vigor em combate.',speciesId:null,unlockLevel:40},
].map(Object.freeze));
const CATALOGO_TECNICAS = Object.freeze([
  TECNICA_BASICA,
  ...TECNICAS_ASSINATURA,
  ...TECNICAS_DESENVOLVIMENTO,
]);

function obterTecnicaPorId(moveId) {
  return CATALOGO_TECNICAS.find(tecnica => tecnica.moveId === moveId) || null;
}

function obterTecnicasDaEspecie(speciesId,nivel=1) {
  return CATALOGO_TECNICAS.filter(tecnica =>
    (tecnica.speciesId === null || tecnica.speciesId === speciesId) && tecnica.unlockLevel<=nivel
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
  TECNICAS_DESENVOLVIMENTO,
  CATALOGO_TECNICAS,
  obterTecnicaPorId,
  obterTecnicasDaEspecie,
  validarCatalogoTecnicas,
};
