'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { handleMaldizer } = require('../../../src/handlers/diversao/brincadeiras');
const { MALDICOES_EXTRA } = require('../../../src/handlers/diversao/maldizer-extra');

const GROUP = '120363000000000000@g.us';
const SENDER = '5511999999999@s.whatsapp.net';

function normalizar(texto) {
  return String(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

test('/maldizer possui exactamente 300 novas maldições únicas', () => {
  assert.equal(MALDICOES_EXTRA.length, 300);
  const normalizadas = MALDICOES_EXTRA.map(normalizar);
  assert.equal(new Set(normalizadas).size, 300);
  assert.ok(MALDICOES_EXTRA.every(frase => frase.includes('{nome}')));
});

test('/maldizer utiliza também as novas opções do banco', async () => {
  const enviados = [];
  const sock = { sendMessage: async (...args) => enviados.push(args) };
  const msg = { key: { remoteJid: GROUP, participant: SENDER, id: 'maldizer-test' } };
  const content = { extendedTextMessage: { contextInfo: {} } };
  const aleatorioOriginal = Math.random;
  Math.random = () => 0.999999;

  try {
    await handleMaldizer(sock, msg, GROUP, 'Pessoa autora', content, { [SENDER]: 'Pessoa autora' });
  } finally {
    Math.random = aleatorioOriginal;
  }

  assert.equal(enviados.length, 1);
  const payload = enviados[0][1];
  assert.match(payload.text, /MALDIÇÃO DE PESSOA AUTORA/u);
  assert.ok(payload.text.includes('O universo vai reservar para *Pessoa autora*'));
  assert.ok(!payload.text.includes('{nome}'));
});
