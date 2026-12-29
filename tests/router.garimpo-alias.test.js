'use strict';
require('./helpers/group-moderation-store').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const router = require('./helpers/router-source');
const { handleMenuJogos } = require('../src/handlers/menus/jogos');
const { handleMenuPrata } = require('../src/handlers/menus/prata');

test('/minerar encaminha para o mesmo handler e sistema de /garimpar', () => {
  assert.match(
    router,
    /matchCmd\(cmdWord, 'garimpar'\)[\s\S]*?matchCmd\(cmdWord, 'minerar'\)[\s\S]*?tituloResultado[\s\S]*?handleGarimpar\(sock, msg, jid, getPrefix, \{ tituloResultado \}\)/
  );
});

test('os menus de jogos e Prata apresentam /garimpar e /minerar em linhas próprias', async () => {
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const jid = '120363000000000000@g.us';
  const msg = { key: { remoteJid: jid } };
  const getPrefix = () => '!';

  await handleMenuJogos(sock, msg, jid, getPrefix);
  await handleMenuPrata(sock, msg, jid, getPrefix);

  assert.equal(sent.length, 2);
  for (const [, payload] of sent) {
    const linhas = payload.text.split(/\r?\n/u);
    assert.ok(linhas.includes('┋⟡ !garimpar'));
    assert.ok(linhas.includes('┋⟡ !minerar'));
  }
});

test('o catálogo de minérios e o cooldown também orientam a usar /minerar', () => {
  const catalogo = fs.readFileSync(path.resolve(__dirname, '../src/utils/economy/garimpo.js'), 'utf8');
  const handler = fs.readFileSync(path.resolve(__dirname, '../src/handlers/diversao/economia/garimpo.js'), 'utf8');

  assert.match(catalogo, /\$\{prefix\}minerar/);
  assert.match(handler, /\$\{prefix\}minerar/);
});
