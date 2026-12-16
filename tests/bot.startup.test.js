'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const startupSource = fs.readFileSync(path.resolve(__dirname, '../src/bot.js'), 'utf8');

test('startup does not overwrite persisted group XP/level activation', () => {
  assert.match(startupSource, /PetSpawn\.desativarTodosNoBoot\(\)/);
  assert.doesNotMatch(startupSource, /GrupoConfig\.desativarTodosNoBoot\(\)/);
  assert.doesNotMatch(startupSource, /CarteiraGrupo\.desativarXpTodosNoBoot\(\)/);
});

test('intervalos globais do processo são geridos pelo Tico Scheduler', () => {
  assert.match(startupSource, /require\('\.\/services\/tico-scheduler'\)/);
  assert.match(startupSource, /scheduleInterval\('billing-maintenance'/);
  assert.match(startupSource, /'download-temp-cleanup'/);
  assert.match(startupSource, /'group-sync'/);
  assert.match(startupSource, /ticoScheduler\.stopAll\(\)/);
  assert.doesNotMatch(startupSource, /billingSchedulerTimer/);
  assert.doesNotMatch(startupSource, /setInterval\(/);
});

test('o fluxo de messages.upsert é registado pelo Tico Runtime', () => {
  assert.match(startupSource, /registerMessageUpsertEvent\(sock/);
  assert.doesNotMatch(startupSource, /sock\.ev\.on\('messages\.upsert'/);
});
