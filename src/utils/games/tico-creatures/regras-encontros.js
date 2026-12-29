'use strict';

const catalogo = require('../../../config/tico-creatures/catalogo');

const MAX_TENTATIVAS = 3;
const HABITAT_ESPECIAL = 'ruinas-do-eco';
const INTERVALO_EVENTO_MS = 7 * 24 * 60 * 60 * 1000;
const INSTRUMENTOS = Object.freeze({
  NONE: Object.freeze({ nome: 'Sintonia livre', bonus: 0 }),
  IRIS: Object.freeze({ nome: 'Esfera Íris', bonus: 10, kit: 2 }),
  AURORA: Object.freeze({ nome: 'Esfera Aurora', bonus: 20, kit: 1 }),
  ECLIPSE: Object.freeze({ nome: 'Esfera Eclipse', bonus: 35, kit: 1 }),
});
function resolverInstrumento(valor = '') {
  const termo = catalogo.normalizarBusca(valor).replace(/^esfera\s+/u, '');
  const aliases = { '': 'NONE', livre: 'NONE', iris: 'IRIS', pokebola: 'IRIS', aurora: 'AURORA', superbola: 'AURORA', eclipse: 'ECLIPSE', ultrabola: 'ECLIPSE' };
  return Object.hasOwn(aliases,termo)?aliases[termo]:null;
}
function resolverHabitat(valor) {
  const termo = catalogo.normalizarBusca(valor);
  if (termo === 'eco') return catalogo.HABITATS.find(h => h.habitatId === HABITAT_ESPECIAL);
  if (/^\d{1,2}$/u.test(termo)) return catalogo.HABITATS[Number(termo)-1] || null;
  return catalogo.HABITATS.find(h => h.habitatId === termo || catalogo.normalizarBusca(h.nome) === termo) || null;
}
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
  if (!Object.hasOwn(INSTRUMENTOS, instrumento)) throw new RangeError('Instrumento especial desconhecido.');
  return Math.max(5, Math.min(95, CHANCES_BASE[especie.rarity] + INSTRUMENTOS[instrumento].bonus));
}

function numeroAleatorio(random) {
  const valor = Number(random());
  if (!Number.isFinite(valor)) throw new TypeError('A fonte aleatória devolveu um valor inválido.');
  return Math.max(0, Math.min(0.999999999, valor));
}

function selecionarEspecieParaHabitat(habitatId, random = Math.random, { especial = false } = {}) {
  if (especial && habitatId === HABITAT_ESPECIAL) return catalogo.CATALOGO_ESPECIES.find(e => e.habitatIds.includes(habitatId) && e.rarity === "Singular");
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
  INSTRUMENTOS,
  resolverInstrumento,
  resolverHabitat,
  HABITAT_ESPECIAL,
  INTERVALO_EVENTO_MS,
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
