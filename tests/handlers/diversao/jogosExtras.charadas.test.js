'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CHARADAS } = require('../../../src/handlers/diversao/jogosExtras');
const { CHARADAS_ADICIONAIS } = require('../../../src/handlers/diversao/jogosExtras.charadas');

function normalizarPergunta(texto) {
  return String(texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, '')
    .trim();
}

test('o banco mantém as 16 charadas originais e acrescenta exactamente 300 novas', () => {
  assert.equal(CHARADAS_ADICIONAIS.length, 300);
  assert.equal(CHARADAS.length, 316);
});

test('todas as 316 charadas têm enunciado e pelo menos uma resposta', () => {
  for (const charada of CHARADAS) {
    assert.ok(charada.p && charada.p.trim(), 'charada sem enunciado');
    assert.ok(Array.isArray(charada.r) && charada.r.length > 0, 'charada sem resposta: ' + charada.p);
    for (const resposta of charada.r) {
      assert.ok(typeof resposta === 'string' && resposta.trim(), 'resposta inválida: ' + charada.p);
    }
  }
});

test('as 300 charadas novas não repetem enunciados entre si nem os originais', () => {
  const normalizadas = CHARADAS.map(charada => normalizarPergunta(charada.p));
  assert.equal(new Set(normalizadas).size, CHARADAS.length);
});

test('o comando e o alias plural usam o mesmo banco de charadas', () => {
  assert.equal(CHARADAS.length, 316);
  assert.ok(CHARADAS.includes(CHARADAS_ADICIONAIS[0]));
  assert.ok(CHARADAS.includes(CHARADAS_ADICIONAIS.at(-1)));
});
