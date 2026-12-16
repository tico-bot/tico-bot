'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleMatar } = require('../../../src/handlers/diversao/brincadeiras');
const { FRASES_MATAR } = require('../../../src/handlers/diversao/matar-frases');

const GROUP = '120363000000000000@g.us';
const SENDER = '5511999999999@s.whatsapp.net';
const TARGET = '5511888888888@s.whatsapp.net';

function criarContexto(contextInfo = {}) {
  const enviados = [];
  const sock = { sendMessage: async (...args) => enviados.push(args) };
  const msg = { key: { remoteJid: GROUP, participant: SENDER, id: 'matar-test' } };
  const content = { extendedTextMessage: { contextInfo } };
  return { sock, msg, content, enviados };
}

test('/matar possui reações variadas e sem repetições', () => {
  assert.ok(FRASES_MATAR.length >= 50);
  assert.equal(new Set(FRASES_MATAR).size, FRASES_MATAR.length);
});

test('/matar identifica a pessoa marcada e envia uma menção real', async () => {
  const contexto = criarContexto({ mentionedJid: [TARGET] });

  await handleMatar(contexto.sock, contexto.msg, contexto.content, GROUP, 'Pessoa autora', {});

  assert.equal(contexto.enviados.length, 1);
  const [jid, payload, options] = contexto.enviados[0];
  assert.equal(jid, GROUP);
  assert.match(payload.text, /^┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓$/m);
  assert.match(payload.text, /┋✦ 💀 MATAR ✦/);
  assert.match(payload.text, /Pessoa autora/);
  assert.match(payload.text, /@5511888888888/);
  assert.match(payload.text, /Cena fictícia de brincadeira/);
  assert.deepEqual(payload.mentions, [TARGET]);
  assert.equal(options.quoted, contexto.msg);
});

test('/matar identifica o autor da mensagem respondida', async () => {
  const contexto = criarContexto({
    participant: TARGET,
    stanzaId: 'mensagem-respondida',
    quotedMessage: { conversation: 'Mensagem original' },
  });

  await handleMatar(contexto.sock, contexto.msg, contexto.content, GROUP, 'Pessoa autora', {});

  assert.equal(contexto.enviados.length, 1);
  const payload = contexto.enviados[0][1];
  assert.match(payload.text, /@5511888888888/);
  assert.deepEqual(payload.mentions, [TARGET]);
});

test('/matar explica como usar quando não há resposta nem menção', async () => {
  const contexto = criarContexto();

  await handleMatar(contexto.sock, contexto.msg, contexto.content, GROUP, 'Pessoa autora', {});

  assert.equal(contexto.enviados.length, 1);
  const payload = contexto.enviados[0][1];
  assert.match(payload.text, /COMO USAR O \/MATAR/);
  assert.match(payload.text, /Responda à mensagem/);
  assert.match(payload.text, /Marque alguém/);
  assert.equal(contexto.enviados[0][2].quoted, contexto.msg);
});
