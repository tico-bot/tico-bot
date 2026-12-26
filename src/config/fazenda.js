'use strict';

// Catálogo central da Fazenda. Valores monetários expressos em Pratas.
// A recompensa é bruta; a liquidação tributária será feita pelo serviço da República.
const NUM_CANTEIROS = 3;
const MINUTO_MS = 60 * 1000;
const HORA_MS = 60 * MINUTO_MS;

const CULTURAS_FAZENDA = Object.freeze({
  milho: Object.freeze({ key: 'milho', nome: '🌽 Milho', tempoMs: 50 * MINUTO_MS, custoSementes: 80, recompensaBruta: 220, xp: 14 }),
  batata: Object.freeze({ key: 'batata', nome: '🥔 Batata', tempoMs: 70 * MINUTO_MS, custoSementes: 110, recompensaBruta: 320, xp: 22 }),
  cenoura: Object.freeze({ key: 'cenoura', nome: '🥕 Cenoura', tempoMs: 85 * MINUTO_MS, custoSementes: 135, recompensaBruta: 400, xp: 28 }),
  morango: Object.freeze({ key: 'morango', nome: '🍓 Morango', tempoMs: 2 * HORA_MS, custoSementes: 190, recompensaBruta: 620, xp: 40 }),
  tomate: Object.freeze({ key: 'tomate', nome: '🍅 Tomate', tempoMs: 155 * MINUTO_MS, custoSementes: 240, recompensaBruta: 830, xp: 48 }),
  berinjela: Object.freeze({ key: 'berinjela', nome: '🍆 Berinjela', tempoMs: 190 * MINUTO_MS, custoSementes: 300, recompensaBruta: 1050, xp: 58 }),
  uva: Object.freeze({ key: 'uva', nome: '🍇 Uva', tempoMs: 260 * MINUTO_MS, custoSementes: 390, recompensaBruta: 1450, xp: 72 }),
  abacaxi: Object.freeze({ key: 'abacaxi', nome: '🍍 Abacaxi', tempoMs: 330 * MINUTO_MS, custoSementes: 520, recompensaBruta: 1950, xp: 90 }),
  melancia: Object.freeze({ key: 'melancia', nome: '🍉 Melancia', tempoMs: 400 * MINUTO_MS, custoSementes: 650, recompensaBruta: 2450, xp: 108 }),
  abobora: Object.freeze({ key: 'abobora', nome: '🎃 Abóbora', tempoMs: 8 * HORA_MS, custoSementes: 800, recompensaBruta: 3100, xp: 130 }),
  cacau: Object.freeze({ key: 'cacau', nome: '🍫 Cacau', tempoMs: 570 * MINUTO_MS, custoSementes: 1050, recompensaBruta: 4100, xp: 160 }),
  coco: Object.freeze({ key: 'coco', nome: '🥥 Coco', tempoMs: 11 * HORA_MS, custoSementes: 1250, recompensaBruta: 5000, xp: 190 }),
  manga: Object.freeze({ key: 'manga', nome: '🥭 Manga', tempoMs: 810 * MINUTO_MS, custoSementes: 1550, recompensaBruta: 6300, xp: 225 }),
  abacate: Object.freeze({ key: 'abacate', nome: '🥑 Abacate', tempoMs: 930 * MINUTO_MS, custoSementes: 1800, recompensaBruta: 7400, xp: 260 }),
  carambola: Object.freeze({ key: 'carambola', nome: '⭐ Carambola', tempoMs: 19 * HORA_MS, custoSementes: 2200, recompensaBruta: 9200, xp: 310 }),
  pitaya: Object.freeze({ key: 'pitaya', nome: '🐉 Pitaya', tempoMs: 24 * HORA_MS, custoSementes: 2700, recompensaBruta: 11400, xp: 380 }),
});

const LISTA_CULTURAS_FAZENDA = Object.freeze(Object.values(CULTURAS_FAZENDA));

module.exports = {
  NUM_CANTEIROS,
  MINUTO_MS,
  HORA_MS,
  CULTURAS_FAZENDA,
  LISTA_CULTURAS_FAZENDA,
};
