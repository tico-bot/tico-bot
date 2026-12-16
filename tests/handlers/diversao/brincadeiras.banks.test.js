'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EU_NUNCA } = require('../../../src/handlers/diversao/brincadeiras-eununca');
const { VERDADES } = require('../../../src/handlers/diversao/brincadeiras-verdades');
const { DESAFIOS } = require('../../../src/handlers/diversao/brincadeiras-desafios');
const { handleEuNunca, handleVerdadeOuDesafio } = require('../../../src/handlers/diversao/brincadeiras');

const TOTAL = 450;
const jid = '120363000000000000@g.us';
const msg = { key: { remoteJid: jid } };

function assertBank(name, bank) {
  assert.equal(bank.length, TOTAL, name + ' deve ter exatamente 450 opções');
  const normalizar = value => value.normalize('NFD')
    .replace(/[\\u0300-\\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  assert.equal(new Set(bank.map(normalizar)).size, TOTAL, name + ' não pode ter duplicatas');
  assert.ok(bank.every(item => typeof item === 'string' && item.trim().length >= 12));
}

test('banco Eu Nunca contém 450 frases únicas', () => {
  assertBank('Eu Nunca', EU_NUNCA);
});

test('bancos Verdade e Desafio contêm 450 opções únicas cada', () => {
  assertBank('Verdade', VERDADES);
  assertBank('Desafio', DESAFIOS);
  assert.ok(EU_NUNCA.some(item => item.startsWith('🔞 ')), 'Eu Nunca deve conter opções adultas sinalizadas');
  assert.ok(VERDADES.some(item => item.startsWith('🔞 ')), 'Verdade deve conter opções adultas sinalizadas');
  assert.ok(DESAFIOS.some(item => item.startsWith('🔞 ')), 'Desafio deve conter opções adultas sinalizadas');
});

test('handleEuNunca sorteia opções ao longo de todo o banco', async () => {
  const originalRandom = Math.random;
  const encontrados = new Set();
  const enviados = [];
  const sock = { sendMessage: async (...args) => enviados.push(args) };
  try {
    for (let i = 0; i < TOTAL; i += 1) {
      let chamada = 0;
      Math.random = () => chamada++ === 0 ? (i + 0.1) / TOTAL : 0;
      enviados.length = 0;
      await handleEuNunca(sock, msg, '', jid);
      const frase = enviados[0][1].text.split('\n\n')[1];
      encontrados.add(frase.slice(2, -2));
    }
  } finally {
    Math.random = originalRandom;
  }
  assert.equal(encontrados.size, TOTAL);
});

test('handleVerdadeOuDesafio alcança todas as 450 verdades e todos os 450 desafios', async () => {
  const originalRandom = Math.random;
  const verdadesEncontradas = new Set();
  const desafiosEncontrados = new Set();
  const enviados = [];
  const sock = { sendMessage: async (...args) => enviados.push(args) };
  try {
    for (let i = 0; i < TOTAL; i += 1) {
      let chamada = 0;
      Math.random = () => chamada++ === 0 ? 0 : (i + 0.1) / TOTAL;
      enviados.length = 0;
      await handleVerdadeOuDesafio(sock, msg, jid);
      verdadesEncontradas.add(enviados[0][1].text.split('\n\n')[2].slice(2));
    }
    for (let i = 0; i < TOTAL; i += 1) {
      let chamada = 0;
      Math.random = () => chamada++ === 0 ? 1 : (i + 0.1) / TOTAL;
      enviados.length = 0;
      await handleVerdadeOuDesafio(sock, msg, jid);
      desafiosEncontrados.add(enviados[0][1].text.split('\n\n')[2].slice(2));
    }
  } finally {
    Math.random = originalRandom;
  }
  assert.equal(verdadesEncontradas.size, TOTAL);
  assert.equal(desafiosEncontrados.size, TOTAL);
});
