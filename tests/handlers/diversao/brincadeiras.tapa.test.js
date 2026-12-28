'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const { handleTapa } = require('../../../src/handlers/diversao/brincadeiras');
const { FRASES_TAPA } = require('../../../src/handlers/diversao/tapa-frases');

const GROUP = '120363000000000000@g.us';
const SENDER = '5511999999999@s.whatsapp.net';
const TARGET = '5511888888888@s.whatsapp.net';

test('/tapa possui 150 reações únicas de estilos variados', () => {
  assert.equal(FRASES_TAPA.length, 150);
  assert.equal(new Set(FRASES_TAPA).size, 150);
});

function criarContexto(contextInfo = {}) {
  const enviados = [];
  const sock = {
    sendMessage: async (...args) => enviados.push(args),
  };
  const msg = {
    key: { remoteJid: GROUP, participant: SENDER, id: 'tapa-test' },
  };
  const content = { extendedTextMessage: { contextInfo } };
  return { sock, msg, content, enviados };
}

test('/tapa identifica quem foi marcado e envia uma menção real', async () => {
  const contexto = criarContexto({ mentionedJid: [TARGET] });

  await handleTapa(contexto.sock, contexto.msg, contexto.content, GROUP, 'Pessoa autora', {});

  assert.equal(contexto.enviados.length, 1);
  const [jid, payload, options] = contexto.enviados[0];
  assert.equal(jid, GROUP);
  assert.match(juntarContinuacoesVisuais(payload.caption), /^┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓$/m);
  assert.match(juntarContinuacoesVisuais(payload.caption), /┋✦ 👋 TAPA ✦/);
  assert.match(juntarContinuacoesVisuais(payload.caption), /┋• 🥊 \*Pessoa autora\* deu um tapa em @5511888888888/);
  assert.doesNotMatch(juntarContinuacoesVisuais(payload.caption), /Brincadeira fictícia/);
  assert.ok(Buffer.isBuffer(payload.video));
  assert.ok(payload.video.length > 0);
  assert.equal(payload.mimetype, 'video/mp4');
  assert.deepEqual(payload.mentions, [TARGET]);
  assert.equal(options.quoted, contexto.msg);
});

test('/tapa usa o autor da mensagem respondida quando não há menção', async () => {
  const contexto = criarContexto({
    participant: TARGET,
    stanzaId: 'mensagem-respondida',
    quotedMessage: { conversation: 'Mensagem original' },
  });

  await handleTapa(contexto.sock, contexto.msg, contexto.content, GROUP, 'Pessoa autora', {});

  assert.equal(contexto.enviados.length, 1);
  const payload = contexto.enviados[0][1];
  assert.match(juntarContinuacoesVisuais(payload.caption), /^┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓$/m);
  assert.match(juntarContinuacoesVisuais(payload.caption), /┋✦ 👋 TAPA ✦/);
  assert.match(juntarContinuacoesVisuais(payload.caption), /┋• 🥊 \*Pessoa autora\* deu um tapa em @5511888888888/);
  assert.doesNotMatch(juntarContinuacoesVisuais(payload.caption), /Brincadeira fictícia/);
  assert.ok(Buffer.isBuffer(payload.video));
  assert.equal(payload.mimetype, 'video/mp4');
  assert.deepEqual(payload.mentions, [TARGET]);
});

test('/tapa explica como usar quando não há resposta nem pessoa marcada', async () => {
  const contexto = criarContexto();

  await handleTapa(contexto.sock, contexto.msg, contexto.content, GROUP, 'Pessoa autora', {});

  assert.equal(contexto.enviados.length, 1);
  const payload = contexto.enviados[0][1];
  assert.match(juntarContinuacoesVisuais(payload.text), /COMO USAR O \/TAPA/);
  assert.match(juntarContinuacoesVisuais(payload.text), /Responda à mensagem/);
  assert.match(juntarContinuacoesVisuais(payload.text), /Marque alguém/);
  assert.ok(payload.text.includes('\n'));
  assert.doesNotMatch(payload.text, /\\\\n/);
});
