'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleAvisar } = require('../../../src/handlers/grupo/comunicacao');

test('/avisar usa cabeçalho compacto e Ghost Mention para todos os participantes PN/LID', async () => {
  const grupo = '120363000000099991@g.us';
  const administrador = '5565999000001@s.whatsapp.net';
  const membro1Lid = '105000000000002@lid';
  const membro1Pn = '5565999000002@s.whatsapp.net';
  const membro2Lid = '105000000000003@lid';
  const membro2Pn = '5565999000003@s.whatsapp.net';
  const participantes = [
    { id: administrador, admin: 'admin' },
    { id: membro1Lid, phoneNumber: membro1Pn },
    { jid: membro2Pn, lid: membro2Lid },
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
  const linhas = payload.text.split(/\r?\n/u);
  assert.match(payload.text, /Reunião hoje às 20h!/);
  assert.match(payload.text, /┋✦ 📢 AVISO DO GRUPO ✦/u);
  assert.ok(linhas[0].length < 40, 'a moldura superior deve ficar compacta');
  assert.ok(payload.text.includes('📅 '));
  assert.ok(payload.text.includes('📋 Aviso nº 1'));
  assert.doesNotMatch(payload.text, /@(?:\d{7,15}|[\w.-]+\.(?:s\.whatsapp\.net|lid))/u);
  assert.deepEqual(payload.mentions, [administrador, membro1Lid, membro2Pn]);
});
