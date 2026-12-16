'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const state = require('../../../src/services/tico-router/state');

test('mantém o mesmo estado partilhado entre consumidores do Router', () => {
  const names = state.contactNames;
  const groups = state.activeGroups;
  const jid = '5511999999999@s.whatsapp.net';

  state.contactNames[jid] = 'Teste Router';
  state.activeGroups.add('120363000000000000@g.us');
  state.setBotJid('bot@s.whatsapp.net');

  assert.equal(state.contactNames, names);
  assert.equal(state.contactNames[jid], 'Teste Router');
  assert.equal(state.activeGroups, groups);
  assert.equal(state.activeGroups.has('120363000000000000@g.us'), true);
  assert.equal(state.getBotJid(), 'bot@s.whatsapp.net');

  delete state.contactNames[jid];
  state.activeGroups.delete('120363000000000000@g.us');
  state.setBotJid(null);
});

test('mapas e conjuntos do Router são instâncias independentes por responsabilidade', () => {
  assert.ok(state.pendingMusic instanceof Map);
  assert.ok(state.pedidosPendentes instanceof Map);
  assert.ok(state.lastTexts instanceof Map);
  assert.ok(state.activeGroups instanceof Set);
});
