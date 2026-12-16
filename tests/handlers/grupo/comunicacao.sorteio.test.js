'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleSorteio } = require('../../../src/handlers/grupo/comunicacao');

test('sorteio aceita t?tulo personalizado e marca o vencedor no WhatsApp', async () => {
  const grupo = '120363000000000000@g.us';
  const vencedor = '5565999990001@s.whatsapp.net';
  const outro = '5565999990002@s.whatsapp.net';
  const enviados = [];
  const sock = {
    getName: jid => jid === vencedor ? 'Pessoa Vencedora' : 'Outro Participante',
    sendMessage: async (...args) => enviados.push(args),
  };
  const msg = { key: { remoteJid: grupo, participant: outro, id: 'sorteio-1' } };
  const content = {
    extendedTextMessage: {
      text: '/sorteio Quem ganhar vira ADM',
      contextInfo: { mentionedJid: [vencedor, outro] },
    },
  };
  const originalRandom = Math.random;
  const originalSetTimeout = global.setTimeout;
  Math.random = () => 0;
  global.setTimeout = callback => { callback(); return 0; };
  try {
    await handleSorteio(sock, msg, content, grupo, '5565999991111@s.whatsapp.net', {}, content.extendedTextMessage.text);
  } finally {
    Math.random = originalRandom;
    global.setTimeout = originalSetTimeout;
  }

  assert.equal(enviados.length, 2);
  assert.match(enviados[0][1].text, /Quem ganhar vira ADM/);
  assert.match(enviados[1][1].text, /Quem ganhar vira ADM/);
  assert.match(enviados[1][1].text, /@5565999990001/);
  assert.match(enviados[1][1].text, /Pessoa Vencedora/);
  assert.deepEqual(enviados[1][1].mentions, [vencedor]);
});

test('sorteio sem t?tulo continua funcionando e tamb?m marca o vencedor', async () => {
  const grupo = '120363000000000001@g.us';
  const vencedor = '5565999990003@s.whatsapp.net';
  const outro = '5565999990004@s.whatsapp.net';
  const enviados = [];
  const sock = {
    getName: jid => jid === vencedor ? 'Vencedor' : 'Participante',
    sendMessage: async (...args) => enviados.push(args),
  };
  const msg = { key: { remoteJid: grupo, participant: outro, id: 'sorteio-2' } };
  const content = { extendedTextMessage: { contextInfo: { mentionedJid: [vencedor, outro] } } };
  const originalRandom = Math.random;
  const originalSetTimeout = global.setTimeout;
  Math.random = () => 0;
  global.setTimeout = callback => { callback(); return 0; };
  try {
    await handleSorteio(sock, msg, content, grupo, '5565999991111@s.whatsapp.net', {}, '/sorteio');
  } finally {
    Math.random = originalRandom;
    global.setTimeout = originalSetTimeout;
  }

  assert.equal(enviados.length, 2);
  assert.equal(enviados[0][1].text.includes(String.fromCodePoint(0x1F381)), false);
  assert.match(enviados[1][1].text, /@5565999990003/);
  assert.deepEqual(enviados[1][1].mentions, [vencedor]);
});

test('sorteio rejeita um t?tulo acima do limite sem iniciar a roleta', async () => {
  const enviados = [];
  const sock = { sendMessage: async (...args) => enviados.push(args) };
  const msg = { key: { remoteJid: 'grupo@g.us' } };
  await handleSorteio(sock, msg, {}, 'grupo@g.us', 'bot@s.whatsapp.net', {}, '/sorteio ' + 'x'.repeat(161));
  assert.equal(enviados.length, 1);
  assert.match(enviados[0][1].text, /160 caracteres/);
});
