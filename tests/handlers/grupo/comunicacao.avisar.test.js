'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleAvisar } = require('../../../src/handlers/grupo/comunicacao');

test('/avisar marca todos os participantes sem exibir @números no texto', async () => {
  const grupo = '120363000000099991@g.us';
  const administrador = '5565999000001@s.whatsapp.net';
  const membro1 = '5565999000002@s.whatsapp.net';
  const membro2 = '5565999000003@s.whatsapp.net';
  const participantes = [
    { id: administrador, admin: 'admin' },
    { id: membro1 },
    { id: membro2 },
  ];
  const enviados = [];
  const sock = {
    groupMetadata: async () => ({ participants: participantes }),
    sendMessage: async (...args) => enviados.push(args),
  };
  const msg = {
    key: {
      remoteJid: grupo,
      participant: administrador,
      id: 'avisar-hidden-mentions-1',
    },
  };

  await handleAvisar(sock, msg, grupo, '!avisar Reunião hoje às 20h!');

  assert.equal(enviados.length, 1);
  const payload = enviados[0][1];
  assert.match(payload.text, /Reunião hoje às 20h!/);
  assert.match(payload.text, /AVISO DO GRUPO/);
  assert.doesNotMatch(payload.text, /@\d{7,15}/);
  assert.deepEqual(payload.mentions, [administrador, membro1, membro2]);
});
