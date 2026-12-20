'use strict';

const CONFIG_TICO_CLT = Object.freeze({
  empresa: Object.freeze({
    taxaAbertura: 2500,
    nomeMinimo: 3,
    nomeMaximo: 40,
    descricaoMaxima: 240,
    limitePorProprietario: 1,
  }),
  proposta: Object.freeze({
    validadeMs: 15 * 60 * 1000,
    cargoMaximo: 60,
    mensagemMaxima: 240,
    salarioMinimo: 1,
    salarioMaximo: 10000000,
  }),
  selecaoAutomatica: Object.freeze({
    duracaoMs: 2 * 60 * 1000,
    intervaloVerificacaoMs: 5 * 1000,
    salarioMinimoReferencia: 600,
    salarioMaximoReferencia: 10000,
    chanceMinima: 10,
    chanceMaxima: 90,
  }),
  folha: Object.freeze({
    aliquotaContribuicaoBolsaTico: 5,
  }),
  beneficios: Object.freeze({
    turnosPorDiaDeFerias: 15,
    turnosParaDecimoTerceiro: 90,
  }),
  jornada: Object.freeze({
    inicioMinutos: 8 * 60,
    fimMinutos: 23 * 60,
    intervaloTurnosMs: 40 * 60 * 1000,
    toleranciaMs: 30 * 60 * 1000,
  }),
});

module.exports = {
  CONFIG_TICO_CLT,
  ...require('./cargos'),
  ...require('./empresas-sistema'),
};
