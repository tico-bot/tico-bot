'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { NUM_CANTEIROS, CULTURAS_FAZENDA, LISTA_CULTURAS_FAZENDA } = require('../../src/config/fazenda');

test('catálogo da Fazenda contém as 16 culturas previstas', () => {
  assert.equal(LISTA_CULTURAS_FAZENDA.length, 16);
  assert.equal(new Set(LISTA_CULTURAS_FAZENDA.map(cultura => cultura.key)).size, 16);
});

test('cada cultura possui custo, maturação, recompensa bruta e XP válidos', () => {
  for (const cultura of LISTA_CULTURAS_FAZENDA) {
    assert.ok(cultura.nome, cultura.key);
    assert.ok(Number.isSafeInteger(cultura.custoSementes) && cultura.custoSementes > 0, cultura.key);
    assert.ok(Number.isSafeInteger(cultura.tempoMs) && cultura.tempoMs > 0, cultura.key);
    assert.ok(Number.isSafeInteger(cultura.recompensaBruta) && cultura.recompensaBruta > cultura.custoSementes, cultura.key);
    assert.ok(Number.isSafeInteger(cultura.xp) && cultura.xp > 0, cultura.key);
  }
});

test('o catálogo e os seus registos são imutáveis e mantêm três canteiros', () => {
  assert.equal(NUM_CANTEIROS, 3);
  assert.equal(Object.isFrozen(CULTURAS_FAZENDA), true);
  assert.equal(Object.isFrozen(CULTURAS_FAZENDA.milho), true);
});
