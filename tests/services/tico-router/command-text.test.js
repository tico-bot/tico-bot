'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCommandTextTools } = require('../../../src/services/tico-router/command-text');

const tools = createCommandTextTools(['!', '.', '/', ',', '#']);

test('detecta os prefixos configurados', () => {
  assert.equal(tools.isAnyCmd('/menu'), true);
  assert.equal(tools.isAnyCmd('#menu'), true);
  assert.equal(tools.isAnyCmd('menu'), false);
});

test('normaliza apenas o nome do comando e preserva argumentos e capitalização', () => {
  assert.equal(tools.normalizeCommandCaption('/PlAy Taylor Swift - Love Story'), '/play Taylor Swift - Love Story');
  assert.equal(tools.normalizeCommandCaption('Texto Normal'), 'Texto Normal');
  assert.equal(tools.normalizeCommandCaption('!STICKER Texto Original'), '!sticker Texto Original');
});

test('reconhece comandos completos e prefixos de comando sem diferenciar caixa', () => {
  assert.equal(tools.matchCmd('/MENU', 'menu'), true);
  assert.equal(tools.matchCmd('/menu extra', 'menu'), false);
  assert.equal(tools.matchCmdStart('/PLAYMP4', 'play'), true);
  assert.equal(tools.matchCmdStart('!play Taylor', 'play'), true);
  assert.equal(tools.matchCmdStart('play Taylor', 'play'), false);
});

test('usa os prefixos de fallback quando não recebe uma lista válida', () => {
  const fallback = createCommandTextTools([]);
  assert.deepEqual(fallback.VALID_PREFIXES, ['!', '.', '/', ',']);
  assert.equal(fallback.matchCmd('/menu', 'menu'), true);
});
