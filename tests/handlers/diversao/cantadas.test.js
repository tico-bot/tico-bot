'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { CANTADAS_EXTRAS, CANTADAS_EXTRAS_POR_TIPO } = require('../../../src/handlers/diversao/cantadas');
const { handleCantada } = require('../../../src/handlers/diversao/brincadeiras');

function normalise(value) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

test('inclui exatamente 360 cantadas extras, distribuídas em doze estilos', () => {
  assert.equal(CANTADAS_EXTRAS.length, 360);
  assert.equal(Object.keys(CANTADAS_EXTRAS_POR_TIPO).length, 12);
  for (const [tipo, frases] of Object.entries(CANTADAS_EXTRAS_POR_TIPO)) {
    assert.equal(frases.length, 30, 'Categoria ' + tipo + ' deveria ter 30 frases.');
  }
  assert.equal(CANTADAS_EXTRAS_POR_TIPO.safadas.length, 30);
  assert.equal(CANTADAS_EXTRAS_POR_TIPO.maiores_18.length, 30);
});

test('as 360 cantadas extras não possuem duplicatas', () => {
  const frases = CANTADAS_EXTRAS.map(normalise);
  assert.equal(new Set(frases).size, 360);
});

test('o comando /cantada sorteia também as novas frases', async () => {
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const originalRandom = Math.random;
  Math.random = () => 0.999999999;

  try {
    await handleCantada(sock, { key: {} }, {}, '120363000000000000@g.us', 'Felipe', {});
  } finally {
    Math.random = originalRandom;
  }

  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /Meu lado comportado está tentando manter a conversa/);
});
