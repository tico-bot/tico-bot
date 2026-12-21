'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createGroupCounterKey,
  incrementGroupCounter,
  countGroupCounter,
  listGroupCounters,
  agruparContadoresPorIdentidade,
} = require('../../src/utils/group-activity');

const groupA = '120363000000000001@g.us';
const groupB = '120363000000000002@g.us';
const pn = '5511999999999@s.whatsapp.net';
const lid = '1234567890@lid';
const normalize = value => String(value || '').split(':')[0].toLowerCase();

test('creates keys only for a group and user identity', () => {
  assert.equal(createGroupCounterKey(groupA, pn), `${groupA}|${pn}`);
  assert.equal(createGroupCounterKey('5511999999999@s.whatsapp.net', pn), null);
  assert.equal(createGroupCounterKey(groupA, ''), null);
});

test('activity counters stay separated between groups', () => {
  const counts = new Map();
  incrementGroupCounter(counts, groupA, pn);
  incrementGroupCounter(counts, groupA, pn);
  incrementGroupCounter(counts, groupB, pn);
  assert.equal(countGroupCounter(counts, groupA, new Set([pn]), normalize), 2);
  assert.equal(countGroupCounter(counts, groupB, new Set([pn]), normalize), 1);
});

test('counts known PN/LID aliases only inside the requested group', () => {
  const counts = new Map([
    [`${groupA}|${pn}`, 56],
    [`${groupA}|${lid}`, 1],
    [`${groupB}|${pn}`, 999],
  ]);
  const apenasGrupoA = listGroupCounters(counts, groupA, normalize);
  assert.equal(countGroupCounter(counts, groupA, new Set([pn, lid]), normalize), 57);
  assert.deepEqual(apenasGrupoA, [[pn, 56], [lid, 1]]);
  assert.deepEqual(
    agruparContadoresPorIdentidade(apenasGrupoA, [{ lid, pn }]),
    [[pn, 57]],
  );
});

test('does not merge different users merely because they share the same display name', () => {
  const outroPn = '5511888888888@s.whatsapp.net';
  const entradas = [[pn, 56], [outroPn, 1]];
  assert.deepEqual(agruparContadoresPorIdentidade(entradas, []), entradas);
});

test('does not merge PN/LID pairs when the mapping is ambiguous', () => {
  const outroPn = '5511888888888@s.whatsapp.net';
  const entradas = [[pn, 56], [lid, 1]];
  const mapeamentosConflitantes = [{ lid, pn }, { lid, pn: outroPn }];
  assert.deepEqual(agruparContadoresPorIdentidade(entradas, mapeamentosConflitantes), entradas);
});

test('registra categorias exclusivas de atividade e mantém os grupos separados', () => {
  const {
    incrementarAtividadeGrupo,
    countGroupActivityCounter,
    listGroupActivityCounters,
    totalizarAtividades,
  } = require('../../src/utils/group-activity');
  const counts = new Map();

  incrementarAtividadeGrupo(counts, groupA, pn, 'messages');
  incrementarAtividadeGrupo(counts, groupA, pn, 'images');
  incrementarAtividadeGrupo(counts, groupA, pn, 'commands');
  incrementarAtividadeGrupo(counts, groupB, pn, 'stickers');

  assert.equal(countGroupActivityCounter(counts, groupA, new Set([pn]), normalize), 3);
  assert.equal(countGroupActivityCounter(counts, groupA, new Set([pn]), normalize, 'images'), 1);
  assert.equal(countGroupActivityCounter(counts, groupB, new Set([pn]), normalize), 1);
  assert.equal(totalizarAtividades(counts.get(groupA + '|' + pn)), 3);
  assert.deepEqual(listGroupActivityCounters(counts, groupA, normalize), [[
    pn,
    { messages: 1, commands: 1, stickers: 0, images: 1, videos: 0, audios: 0, documents: 0, interactions: 0, other: 0, total: 3 },
  ]]);
});

test('combina categorias PN/LID apenas com vínculo oficial não ambíguo', () => {
  const {
    incrementarAtividadeGrupo,
    listGroupActivityCounters,
    agruparAtividadesPorIdentidade,
  } = require('../../src/utils/group-activity');
  const counts = new Map();

  incrementarAtividadeGrupo(counts, groupA, pn, 'messages');
  incrementarAtividadeGrupo(counts, groupA, lid, 'stickers');
  const entradas = listGroupActivityCounters(counts, groupA, normalize);

  assert.deepEqual(agruparAtividadesPorIdentidade(entradas, [{ lid, pn }]), [[
    pn,
    { messages: 1, commands: 0, stickers: 1, images: 0, videos: 0, audios: 0, documents: 0, interactions: 0, other: 0, total: 2 },
  ]]);
  assert.equal(
    agruparAtividadesPorIdentidade(entradas, [{ lid, pn }, { lid, pn: '5511888888888@s.whatsapp.net' }]).length,
    2,
  );
});
