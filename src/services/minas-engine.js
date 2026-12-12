'use strict';

const { randomInt } = require('node:crypto');

const TOTAL_CASAS = 25;
const MINAS_PERMITIDAS = Object.freeze([3, 5, 8, 12]);
const RETORNO_TEORICO = 0.96;

function validarQuantidadeMinas(valor) {
  return Number.isSafeInteger(valor) && MINAS_PERMITIDAS.includes(valor);
}

function sortearMinas(quantidade) {
  if (!validarQuantidadeMinas(quantidade)) {
    throw new RangeError('Quantidade de minas inválida.');
  }

  const selecionadas = new Set();
  while (selecionadas.size < quantidade) {
    selecionadas.add(randomInt(TOTAL_CASAS));
  }
  return [...selecionadas].sort((a, b) => a - b);
}

function calcularMultiplicador(quantidadeMinas, casasSegurasAbertas, retorno = RETORNO_TEORICO) {
  if (!validarQuantidadeMinas(quantidadeMinas)
      || !Number.isSafeInteger(casasSegurasAbertas)
      || casasSegurasAbertas < 0
      || casasSegurasAbertas > TOTAL_CASAS - quantidadeMinas
      || !Number.isFinite(retorno)
      || retorno <= 0 || retorno > 1) {
    throw new RangeError('Parâmetros inválidos para calcular o prêmio.');
  }

  let probabilidadeSobrevivencia = 1;
  for (let i = 0; i < casasSegurasAbertas; i++) {
    probabilidadeSobrevivencia *= (TOTAL_CASAS - quantidadeMinas - i) / (TOTAL_CASAS - i);
  }
  if (probabilidadeSobrevivencia <= 0) {
    throw new RangeError('Não há probabilidade válida para esta rodada.');
  }
  return retorno / probabilidadeSobrevivencia;
}

function calcularPremio(aposta, quantidadeMinas, casasSegurasAbertas) {
  if (!Number.isSafeInteger(aposta) || aposta <= 0) {
    throw new RangeError('A aposta deve ser um inteiro positivo.');
  }
  return Math.floor(aposta * calcularMultiplicador(quantidadeMinas, casasSegurasAbertas));
}

module.exports = {
  TOTAL_CASAS,
  MINAS_PERMITIDAS,
  RETORNO_TEORICO,
  validarQuantidadeMinas,
  sortearMinas,
  calcularMultiplicador,
  calcularPremio,
};
