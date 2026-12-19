'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  TEMPO,
  calcularDescontoAtraso,
} = require('../../../src/handlers/diversao/emprego');

const minuto = 60_000;

test('nao desconta quando nao ha atraso ou o atraso e invalido', () => {
  assert.equal(calcularDescontoAtraso(800, 0), 0);
  assert.equal(calcularDescontoAtraso(800, -5 * minuto), 0);
  assert.equal(calcularDescontoAtraso(800, Number.NaN), 0);
  assert.equal(calcularDescontoAtraso(0, 10 * minuto), 0);
});

test('desconta proporcionalmente ao atraso em relacao ao turno de 40 minutos', () => {
  assert.equal(calcularDescontoAtraso(800, 10 * minuto), 200);
  assert.equal(calcularDescontoAtraso(800, 20 * minuto), 400);
  assert.equal(calcularDescontoAtraso(800, 30 * minuto), 600);
});

test('o desconto e calculado sobre o salario ja ajustado por multiplicadores', () => {
  assert.equal(calcularDescontoAtraso(1_200, 10 * minuto), 300);
});

test('nao desconta mais do que a janela de tolerancia permite', () => {
  assert.equal(
    calcularDescontoAtraso(800, 45 * minuto),
    Math.round(800 * TEMPO.JANELA_MS / TEMPO.COOLDOWN_MS),
  );
});

test('arredonda o valor monetario para Prata inteira', () => {
  assert.equal(calcularDescontoAtraso(101, 20 * minuto), 51);
});
