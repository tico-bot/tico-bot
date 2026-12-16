'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { handleHetero } = require('../../../src/handlers/diversao/brincadeiras');
const { handleMenuJogos } = require('../../../src/handlers/menus/jogos');

test('handleHetero envia o heterometro, a percentagem e o nome do autor', async t => {
  const originalRandom = Math.random;
  Math.random = () => 0.42;
  t.after(() => { Math.random = originalRandom; });

  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const msg = {
    key: {
      participant: '5511999999999@s.whatsapp.net',
      remoteJid: '120363000000000000@g.us',
    },
  };

  const contactNames = { [msg.key.participant]: 'Pessoa Teste' };
  await handleHetero(sock, msg, {}, msg.key.remoteJid, 'Pessoa Teste', contactNames);

  assert.equal(sent.length, 1);
  const [jid, payload, options] = sent[0];
  assert.equal(jid, msg.key.remoteJid);
  assert.ok(payload.text.includes('HETERÔMETRO'));
  assert.match(payload.text, /PESSOA TESTE/);
  assert.match(payload.text, /42%/);
  assert.deepEqual(payload.mentions, []);
  assert.equal(payload.text.split('\n').length, 5);
  assert.equal(options.quoted, msg);
});


test('handleHetero utiliza a pessoa mencionada e preserva a marcação', async t => {
  const originalRandom = Math.random;
  Math.random = () => 0.1;
  t.after(() => { Math.random = originalRandom; });

  const sender = '5511999999999@s.whatsapp.net';
  const target = '5511888888888@s.whatsapp.net';
  const group = '120363000000000000@g.us';
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const msg = { key: { participant: sender, remoteJid: group } };
  const content = { extendedTextMessage: { contextInfo: { mentionedJid: [target] } } };
  const contactNames = { [target]: 'Pessoa Marcada' };

  await handleHetero(sock, msg, content, group, 'Autor', contactNames);

  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /PESSOA MARCADA/);
  assert.deepEqual(sent[0][1].mentions, [target]);
});

test('router reconhece /hetero e /h\u00e9tero como aliases do mesmo handler', () => {
  const router = fs.readFileSync(path.resolve(__dirname, '../../../src/router.js'), 'utf8');
  assert.ok(router.includes("matchCmdStart(cmd, 'hetero') || matchCmdStart(cmd, 'hétero')"));
  assert.match(router, /diversaoHandler\.handleHetero\(sock, msg, content, jid, author, contactNames\)/);
});

test('menu de jogos apresenta os dois aliases sem marcadores de menção', async () => {
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const jid = '120363000000000000@g.us';
  const msg = { key: { remoteJid: jid } };

  await handleMenuJogos(sock, msg, jid, () => '!');

  assert.equal(sent.length, 1);
  const menu = sent[0][1].text;
  const linhas = menu.split(/\r?\n/u);
  assert.ok(linhas.includes('┋⟡ !hetero'));
  assert.ok(linhas.includes('┋⟡ !hétero'));
  assert.ok(!linhas.some(linha => /^┋⟡ !h[eé]tero\s+@/u.test(linha)));
});
