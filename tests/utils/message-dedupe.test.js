'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarDeduplicadorMensagens } = require('../../src/utils/message-dedupe');

test('registra uma mensagem apenas uma vez', () => {
  const dedupe = criarDeduplicadorMensagens({ now: () => 1000 });
  assert.equal(dedupe.registrar('grupo@g.us|usuario@s.whatsapp.net|msg-1'), true);
  assert.equal(dedupe.registrar('grupo@g.us|usuario@s.whatsapp.net|msg-1'), false);
});

test('não confunde IDs iguais enviados em conversas diferentes', () => {
  const dedupe = criarDeduplicadorMensagens({ now: () => 1000 });
  assert.equal(dedupe.registrar('grupo-a@g.us|usuario@s.whatsapp.net|msg-1'), true);
  assert.equal(dedupe.registrar('grupo-b@g.us|usuario@s.whatsapp.net|msg-1'), true);
});

test('restaura registros persistidos e descarta registros expirados', () => {
  const agora = 20_000;
  const anterior = criarDeduplicadorMensagens({ now: () => agora - 1000 });
  anterior.registrar('chat@g.us|usuario@s.whatsapp.net|msg-1');

  const atual = criarDeduplicadorMensagens({
    registros: anterior.exportar(),
    ttlMs: 5000,
    now: () => agora,
  });
  assert.equal(atual.registrar('chat@g.us|usuario@s.whatsapp.net|msg-1'), false);

  const expirado = criarDeduplicadorMensagens({
    registros: anterior.exportar(),
    ttlMs: 500,
    now: () => agora,
  });
  assert.equal(expirado.registrar('chat@g.us|usuario@s.whatsapp.net|msg-1'), true);
});

test('limita a memória aos registros mais recentes', () => {
  let agora = 1000;
  const dedupe = criarDeduplicadorMensagens({ maxEntries: 2, now: () => agora++ });
  dedupe.registrar('a');
  dedupe.registrar('b');
  dedupe.registrar('c');
  assert.equal(dedupe.vistos.size, 2);
  assert.equal(dedupe.registrar('a'), true);
});

test('recusa chaves de evento vazias ou inválidas', () => {
  const dedupe = criarDeduplicadorMensagens({ now: () => 1000 });
  assert.equal(dedupe.registrar(''), false);
  assert.equal(dedupe.registrar(null), false);
  assert.equal(dedupe.vistos.size, 0);
});
