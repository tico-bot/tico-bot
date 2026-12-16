'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { escolherAvisoInterativo } = require('../../../src/handlers/utilidade/avisos-interativos');

test('seleciona uma mensagem existente e ignora entradas inválidas', () => {
  const resultado = escolherAvisoInterativo([' primeira ', null, '', 'segunda']);
  assert.ok(['primeira', 'segunda'].includes(resultado));
});

test('evita repetir a última mensagem quando há outras variantes', () => {
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    assert.equal(escolherAvisoInterativo(['primeira', 'segunda'], 'primeira'), 'segunda');
  } finally {
    Math.random = originalRandom;
  }
});

test('retorna mensagem vazia quando não há variantes válidas', () => {
  assert.equal(escolherAvisoInterativo([null, '  ', 42]), '');
});
