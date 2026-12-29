'use strict';

const catalogo = require('./tecnicas');

const PARAMETROS_PROVISORIOS = Object.freeze({
  tc_escudo_sereno:Object.freeze({category:'DEFENSE',power:0,priority:3,cooldownTurns:2,effectType:'GUARD',effectPower:55}),
  tc_onda_impulso:Object.freeze({category:'CONTROL',power:16,priority:0,cooldownTurns:2,effectType:'SLOW',effectDuration:1}),
  tc_respiro_vital:Object.freeze({category:'SUPPORT',power:0,priority:0,cooldownTurns:3,effectType:'HEAL',effectPower:12}),
  tc_impacto_basico: Object.freeze({
    category: 'OFFENSIVE', power: 20, priority: 0, cooldownTurns: 0,
  }),
  ability_cendril_brasa_guardada: Object.freeze({
    category: 'CONTROL', power: 28, priority: 0, cooldownTurns: 2,
    effectType: 'BURN', effectDuration: 2,
  }),
  ability_fulgorim_po_de_cinza: Object.freeze({
    category: 'CONTROL', power: 26, priority: 0, cooldownTurns: 1,
    effectType: 'SLOW', effectDuration: 2,
  }),
  ability_lutrim_correnteza: Object.freeze({
    category: 'OFFENSIVE', power: 24, priority: 1, cooldownTurns: 1,
  }),
  ability_nacoral_concha_de_mare: Object.freeze({
    category:'DEFENSE',power:0,priority:3,cooldownTurns:2,effectType:'GUARD',effectPower:55,
  }),
  ability_brotillo_broto_curativo: Object.freeze({
    category: 'SUPPORT', power: 0, priority: 0, cooldownTurns: 3,
    effectType: 'HEAL', effectPower: 28,
  }),
  ability_musgato_veu_de_esporos: Object.freeze({
    category: 'CONTROL', power: 24, priority: 0, cooldownTurns: 2,
    effectType: 'SLOW', effectDuration: 2,
  }),
  ability_zuneco_estalo_rapido: Object.freeze({
    category: 'OFFENSIVE', power: 30, priority: 2, cooldownTurns: 1,
  }),
  ability_raiapisco_salto_condutor: Object.freeze({
    category: 'OFFENSIVE', power: 28, priority: 0, cooldownTurns: 2,
  }),
  ability_nimbreu_nevoa_silenciosa: Object.freeze({
    category: 'CONTROL', power: 18, priority: 0, cooldownTurns: 2,
    effectType: 'EXPOSED', effectDuration: 1,
  }),
  ability_umbravox_eco_velado: Object.freeze({
    category: 'CONTROL', power: 22, priority: 0, cooldownTurns: 3,
    effectType: 'EXPOSED', effectDuration: 1,
  }),
  ability_pedrux_carapaca_compacta: Object.freeze({
    category:'DEFENSE',power:0,priority:3,cooldownTurns:2,effectType:'GUARD',effectPower:55,
  }),
  ability_geodino_nucleo_prismatico: Object.freeze({
    category:'DEFENSE',power:0,priority:3,cooldownTurns:2,effectType:'GUARD',effectPower:55,
  }),
});

function obterTecnicaDeCombate(moveId) {
  const tecnica = catalogo.obterTecnicaPorId(moveId);
  const parametros = PARAMETROS_PROVISORIOS[moveId];
  if (!tecnica || !parametros) return null;
  return Object.freeze({
    moveId: tecnica.moveId,
    name: tecnica.name,
    affinity: tecnica.affinity,
    description: tecnica.description,
    ...parametros,
  });
}

function prepararTecnicasDeCombate(ids) {
  const valores = Array.isArray(ids) ? ids : [];
  return valores.map(obterTecnicaDeCombate).filter(Boolean);
}

function validarCatalogoCombate() {
  const erros = [];
  const ids = catalogo.CATALOGO_TECNICAS.map(item => item.moveId);
  for (const id of ids) {
    if (!PARAMETROS_PROVISORIOS[id]) erros.push('Parâmetros de combate ausentes: ' + id);
  }
  for (const id of Object.keys(PARAMETROS_PROVISORIOS)) {
    if (!ids.includes(id)) erros.push('Parâmetros apontam para uma técnica inexistente: ' + id);
  }
  for (const [id, valores] of Object.entries(PARAMETROS_PROVISORIOS)) {
    if (!['OFFENSIVE', 'DEFENSE', 'CONTROL', 'SUPPORT'].includes(valores.category)) {
      erros.push('Categoria inválida: ' + id);
    }
    if (!Number.isInteger(valores.power) || valores.power < 0 || valores.power > 100) {
      erros.push('Poder inválido: ' + id);
    }
    if (valores.category === 'OFFENSIVE' && valores.power < 1) {
      erros.push('Técnica ofensiva precisa de poder: ' + id);
    }
    if (['DEFENSE', 'SUPPORT'].includes(valores.category) && valores.power !== 0) {
      erros.push('Técnica defensiva/de suporte não deve causar dano: ' + id);
    }
  }
  return { valido: erros.length === 0, erros };
}

module.exports = {
  PARAMETROS_PROVISORIOS,
  obterTecnicaDeCombate,
  prepararTecnicasDeCombate,
  validarCatalogoCombate,
};
