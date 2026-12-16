'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  TOTAL_CASAS,
  MINAS_PERMITIDAS,
  sortearMinas,
  calcularMultiplicador,
  calcularPremio,
} = require('../../src/services/minas-engine');

test('o sorteio cria posições únicas e dentro do tabuleiro', () => {
  for (const quantidade of MINAS_PERMITIDAS) {
    const minas = sortearMinas(quantidade);
    assert.equal(minas.length, quantidade);
    assert.equal(new Set(minas).size, quantidade);
    assert.ok(minas.every(posicao => Number.isInteger(posicao) && posicao >= 0 && posicao < TOTAL_CASAS));
  }
});

test('o multiplicador respeita a probabilidade acumulada e o retorno teórico de 96%', () => {
  assert.equal(calcularMultiplicador(5, 0), 0.96);
  assert.equal(calcularMultiplicador(5, 1), 1.2);
  const segundoPasso = calcularMultiplicador(5, 2);
  assert.ok(segundoPasso > 1.2);
  assert.equal(calcularPremio(500, 5, 1), 600);
  assert.equal(calcularPremio(500, 5, 2), Math.floor(500 * segundoPasso));
});

test('o motor rejeita dificuldades, passos e valores inválidos', () => {
  assert.throws(() => sortearMinas(4), RangeError);
  assert.throws(() => calcularMultiplicador(5, -1), RangeError);
  assert.throws(() => calcularMultiplicador(12, 14), RangeError);
  assert.throws(() => calcularPremio(10.5, 5, 1), RangeError);
});
