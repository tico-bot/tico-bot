'use strict';

const catalogo = require('../../../config/tico-creatures/catalogo');

const MAX_TENTATIVAS = 3;
const DURACAO_ENCONTRO_MS = 60 * 60 * 1000;
const INTERVALO_SPAWN_MS = 30 * 60 * 1000;
const DURACAO_RESERVA_MS = 30 * 1000;
const PESOS_RARIDADE = Object.freeze({ Comum: 60, Incomum: 28, Raro: 12, Singular: 0 });
const CHANCES_BASE = Object.freeze({ Comum: 75, Incomum: 58, Raro: 38, Singular: 18 });
const HABITATS_REGULARES = Object.freeze(
  catalogo.HABITATS.filter(item => item.habitatId !== 'ruinas-do-eco')
);

function calcularChanceCaptura(especie, instrumento = 'NONE') {
  if (!especie || !Object.hasOwn(CHANCES_BASE, especie.rarity)) {
    throw new TypeError('A raridade da espécie não permite calcular a sintonia.');
  }
  if (instrumento !== 'NONE') {
    throw new RangeError('Este lote aceita apenas sintonia sem instrumento especial.');
  }
  return Math.max(5, Math.min(95, CHANCES_BASE[especie.rarity]));
}

function numeroAleatorio(random) {
  const valor = Number(random());
  if (!Number.isFinite(valor)) throw new TypeError('A fonte aleatória devolveu um valor inválido.');
  return Math.max(0, Math.min(0.999999999, valor));
}

function selecionarEspecieParaHabitat(habitatId, random = Math.random) {
  const elegiveis = catalogo.CATALOGO_ESPECIES.filter(especie =>
    especie.habitatIds.includes(habitatId) && PESOS_RARIDADE[especie.rarity] > 0
  );
  if (!elegiveis.length) throw new RangeError('Não existem espécies regulares para este habitat.');

  const contagemPorRaridade = new Map();
  for (const especie of elegiveis) {
    contagemPorRaridade.set(
      especie.rarity,
      (contagemPorRaridade.get(especie.rarity) || 0) + 1
    );
  }

  const ponderadas = elegiveis.map(especie => ({
    especie,
    peso: PESOS_RARIDADE[especie.rarity] / contagemPorRaridade.get(especie.rarity),
  }));
  const pesoTotal = ponderadas.reduce((total, item) => total + item.peso, 0);
  let sorteio = numeroAleatorio(random) * pesoTotal;

  for (const item of ponderadas) {
    sorteio -= item.peso;
    if (sorteio < 0) return item.especie;
  }
  return ponderadas[ponderadas.length - 1].especie;
}

function proximoHabitat(habitatAnterior) {
  const indice = HABITATS_REGULARES.findIndex(item => item.habitatId === habitatAnterior);
  return HABITATS_REGULARES[(indice + 1) % HABITATS_REGULARES.length];
}

module.exports = {
  MAX_TENTATIVAS,
  DURACAO_ENCONTRO_MS,
  INTERVALO_SPAWN_MS,
  DURACAO_RESERVA_MS,
  PESOS_RARIDADE,
  CHANCES_BASE,
  HABITATS_REGULARES,
  calcularChanceCaptura,
  numeroAleatorio,
  selecionarEspecieParaHabitat,
  proximoHabitat,
};
