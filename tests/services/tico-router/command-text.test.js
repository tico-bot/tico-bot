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

test('ignora mensagens formadas apenas por prefixos, sem nome de comando', () => {
  for (const value of ['!', '.', '/', ',', '#', '!!', '!#']) {
    assert.equal(tools.isPrefixOnly(value), true, value + ' deve ser tratado como prefixo sem comando');
  }

  for (const value of ['', 'menu', '!menu', '! menu', 'Texto normal']) {
    assert.equal(tools.isPrefixOnly(value), false, value + ' não é apenas um prefixo');
  }
});

test('normaliza apenas o nome do comando e preserva argumentos e capitalização', () => {
  assert.equal(tools.normalizeCommandCaption('/PlAy Taylor Swift - Love Story'), '/play Taylor Swift - Love Story');
  assert.equal(tools.normalizeCommandCaption('Texto Normal'), 'Texto Normal');
  assert.equal(tools.normalizeCommandCaption('!STICKER Texto Original'), '!sticker Texto Original');
});

test('normaliza prefixos personalizados para o prefixo interno sem alterar os prefixos padrão', () => {
  assert.equal(tools.normalizeCommandCaption('?PLAY Taylor Swift', '?'), '!play Taylor Swift');
  assert.equal(tools.normalizeCommandCaption('7MENU', '7'), '!menu');
  assert.equal(tools.normalizeCommandCaption('#MENU', '#'), '#menu');
  assert.equal(tools.normalizeCommandCaption('!MENU', '?'), '!menu');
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
