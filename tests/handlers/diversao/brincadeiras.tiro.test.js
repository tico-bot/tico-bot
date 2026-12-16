'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { handleTiro } = require('../../../src/handlers/diversao/brincadeiras');
const { TIROS_EXTRA } = require('../../../src/handlers/diversao/tiro-extra');

const GROUP = '120363000000000000@g.us';
const SHOOTER = '5511999999999@s.whatsapp.net';
const TARGET = '5511888888888@s.whatsapp.net';

function contexto() {
  const mensagens = [];
  const sock = {
    getName: () => 'Alvo Teste',
    sendMessage: async (...args) => mensagens.push(args),
  };
  const msg = {
    key: { remoteJid: GROUP, participant: SHOOTER },
  };
  const content = {
    extendedTextMessage: {
      contextInfo: { mentionedJid: [TARGET] },
    },
  };
  return { sock, msg, content, mensagens };
}

async function executarComAleatorios(valores, executar) {
  const original = Math.random;
  const fila = [...valores];
  Math.random = () => fila.length ? fila.shift() : 0;
  try {
    await executar();
  } finally {
    Math.random = original;
  }
}

test('o /tiro possui exatamente 200 resultados novos, únicos e equilibrados', () => {
  assert.equal(TIROS_EXTRA.acertos.length, 100);
  assert.equal(TIROS_EXTRA.erros.length, 100);
  const todos = [...TIROS_EXTRA.acertos, ...TIROS_EXTRA.erros];
  assert.equal(todos.length, 200);
  assert.equal(new Set(todos).size, 200);
  assert.ok(todos.every(frase => frase.includes('{atirador}') && frase.includes('{alvo}')));
});

test('o acerto usa o cartão compacto, mantém menção e sorteia uma frase extra', async () => {
  const { sock, msg, content, mensagens } = contexto();
  await executarComAleatorios([0.1, 0.999999], () =>
    handleTiro(sock, msg, content, GROUP, 'Atirador Teste', {})
  );

  const payload = mensagens[0][1];
  assert.match(payload.text, /TIRO CERTEIRO/);
  assert.match(payload.text, /Atirador Teste/);
  assert.match(payload.text, /Alvo Teste/);
  assert.ok(payload.text.includes(TIROS_EXTRA.acertos.at(-1)
    .replaceAll('{atirador}', 'Atirador Teste')
    .replaceAll('{alvo}', 'Alvo Teste')));
  assert.doesNotMatch(payload.text, /╔══════════════════════╗|🔥 Tico 🔥/);
  assert.deepEqual(payload.mentions, [TARGET]);
});

test('o erro usa o cartão compacto e sorteia uma frase extra', async () => {
  const { sock, msg, content, mensagens } = contexto();
  await executarComAleatorios([0.9, 0.999999], () =>
    handleTiro(sock, msg, content, GROUP, 'Atirador Teste', {})
  );

  const payload = mensagens[0][1];
  assert.match(payload.text, /TIRO ERRADO/);
  assert.ok(payload.text.includes(TIROS_EXTRA.erros.at(-1)
    .replaceAll('{atirador}', 'Atirador Teste')
    .replaceAll('{alvo}', 'Alvo Teste')));
  assert.doesNotMatch(payload.text, /╔══════════════════════╗|🔥 Tico 🔥/);
  assert.deepEqual(payload.mentions, [TARGET]);
});
