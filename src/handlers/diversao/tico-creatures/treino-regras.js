'use strict';

const FOCOS_TREINO = Object.freeze(['potencia', 'guarda', 'mobilidade', 'equilibrio']);
const NOMES_FOCO = Object.freeze({
  potencia: 'Potência',
  guarda: 'Guarda',
  mobilidade: 'Mobilidade',
  equilibrio: 'Equilíbrio',
});
const ATRIBUTOS = Object.freeze({
  vigor: 'vigor',
  ataque: 'attack',
  attack: 'attack',
  defesa: 'defense',
  defense: 'defense',
  agilidade: 'agility',
  agility: 'agility',
});
const NOMES_ATRIBUTO = Object.freeze({
  vigor: 'Vigor',
  attack: 'Ataque',
  defense: 'Defesa',
  agility: 'Agilidade',
});

function interpretarIndice(argumento) {
  const valor = String(argumento || '').trim();
  if (!/^\d{1,6}$/u.test(valor)) return null;
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

function analisarTreino(argumento) {
  const partes = String(argumento || '').trim().toLocaleLowerCase('pt-BR').split(/\s+/u).filter(Boolean);
  if (!partes.length || partes.length > 2 || !/^\d{1,6}$/u.test(partes[0])) return null;
  const indice = Number(partes[0]);
  const foco = (partes[1] || 'equilibrio').normalize('NFD').replace(/[\u0300-\u036f]/gu, '');
  if (!Number.isSafeInteger(indice) || indice < 1 || !FOCOS_TREINO.includes(foco)) return null;
  return { indice, foco };
}

function analisarDistribuicao(argumento) {
  const partes = String(argumento || '').trim().toLocaleLowerCase('pt-BR').split(/\s+/u).filter(Boolean);
  if (partes.length < 2 || partes.length > 3 || !/^\d{1,6}$/u.test(partes[0])) return null;
  const indice = Number(partes[0]);
  const atributo = ATRIBUTOS[partes[1]];
  const quantidade = partes[2] === undefined ? 1 : Number(partes[2]);
  if (!Number.isSafeInteger(indice) || indice < 1 || !atributo ||
      !Number.isSafeInteger(quantidade) || quantidade < 1 || quantidade > 8) return null;
  return { indice, atributo, quantidade };
}

function formatarRestante(milliseconds) {
  const minutos = Math.max(1, Math.ceil(Number(milliseconds || 0) / 60000));
  return minutos < 60 ? minutos + ' min' :
    Math.floor(minutos / 60) + ' h ' + (minutos % 60) + ' min';
}

module.exports = {
  FOCOS_TREINO,
  NOMES_FOCO,
  NOMES_ATRIBUTO,
  interpretarIndice,
  analisarTreino,
  analisarDistribuicao,
  formatarRestante,
};
