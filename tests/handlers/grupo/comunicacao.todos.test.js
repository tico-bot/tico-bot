'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleTodos } = require('../../../src/handlers/grupo/comunicacao');

test('/todos usa cabeçalho ornamental compacto e Ghost Mention', async () => {
  const grupo = '120363000000099981@g.us';
  const administrador = '5565999000101@s.whatsapp.net';
  const membroLid = '54932916985894@lid';
  const membro = '5565999000103@s.whatsapp.net';
  const participantes = [
    { id: administrador, admin: 'admin' },
    { id: membroLid, phoneNumber: '5565999000102' },
    { id: membro },
    { id: membro },
    { id: 'identificador-invalido' },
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
      id: 'todos-ghost-mention-1',
    },
  };

  await handleTodos(sock, msg, grupo, '!todos Reuni\u00e3o hoje \u00e0s 20h!');

  assert.equal(enviados.length, 1);
  const [destino, payload, options] = enviados[0];
  const linhas = payload.text.split(/\r?\n/u);
  assert.equal(destino, grupo);
  assert.ok(linhas[0].startsWith('\u250f\u2509') && linhas[0].endsWith('\u2513'));
  assert.ok(linhas[2].startsWith('\u2517\u2509') && linhas[2].endsWith('\u251b'));
  assert.ok(linhas[0].length < 30, 'a moldura deve permanecer compacta');
  assert.equal(linhas[1], '\u250b\u2726 \u{1F4E2} Aten\u00e7\u00e3o! \u2726');
  assert.ok(payload.text.includes('Reuni\u00e3o hoje \u00e0s 20h!'));
  assert.doesNotMatch(payload.text, /@\d{7,20}(?:@lid|@s\.whatsapp\.net)/);
  assert.deepEqual(payload.mentions, [administrador, membroLid, membro]);
  assert.equal(options.quoted, msg);
});

test('/todos mostra apenas o cabeçalho compacto quando não há texto personalizado', async () => {
  const grupo = '120363000000099982@g.us';
  const administrador = '5565999000201@s.whatsapp.net';
  const enviados = [];
  const sock = {
    groupMetadata: async () => ({ participants: [{ id: administrador, admin: 'admin' }] }),
    sendMessage: async (...args) => enviados.push(args),
  };
  const msg = { key: { remoteJid: grupo, participant: administrador, id: 'todos-ghost-mention-2' } };

  await handleTodos(sock, msg, grupo, '!todos');

  const linhas = enviados[0][1].text.split(/\r?\n/u);
  assert.equal(linhas[1], '\u250b\u2726 \u{1F4E2} Aten\u00e7\u00e3o! \u2726');
  assert.equal(linhas.length, 4);
  assert.deepEqual(enviados[0][1].mentions, [administrador]);
});

test('/todos substitui o cabeçalho antigo sem duplicar título ou bordas', async () => {
  const grupo = '120363000000099983@g.us';
  const administrador = '5565999000301@s.whatsapp.net';
  const enviados = [];
  const sock = {
    groupMetadata: async () => ({ participants: [{ id: administrador, admin: 'admin' }] }),
    sendMessage: async (...args) => enviados.push(args),
  };
  const msg = { key: { remoteJid: grupo, participant: administrador, id: 'todos-ghost-mention-3' } };
  const antigo = [
    '\u250f\u2509old\u2509\u2513',
    '\u250b\u2726 \u{1F4E2} Aten\u00e7\u00e3o galera! \u2726',
    '\u2517\u2509old\u2509\u251b',
    'Reuni\u00e3o geral \u00e0s 20h.',
    '\u250b\u2501'.repeat(8),
  ].join('\n');

  await handleTodos(sock, msg, grupo, '!todos ' + antigo);

  const linhas = enviados[0][1].text.split(/\r?\n/u);
  assert.equal(linhas[1], '\u250b\u2726 \u{1F4E2} Aten\u00e7\u00e3o! \u2726');
  assert.ok(enviados[0][1].text.includes('Reuni\u00e3o geral \u00e0s 20h.'));
  assert.equal(enviados[0][1].text.includes('Aten\u00e7\u00e3o galera'), false);
});