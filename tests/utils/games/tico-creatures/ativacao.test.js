'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  obterAtivacao,
  analisarConfiguracaoAtivacao,
} = require('../../../../src/utils/games/tico-creatures/ativacao');

test('todas as funcionalidades permanecem desligadas sem configuração explícita', () => {
  const env = {};
  for (const feature of ['exploration', 'progression', 'team', 'battle']) {
    assert.equal(obterAtivacao(feature, 'grupo@g.us', env), false);
  }
  assert.equal(analisarConfiguracaoAtivacao(env).every(item => item.status === 'DISABLED'), true);
});

test('uma funcionalidade só autoriza grupos presentes na allowlist', () => {
  const env = {
    TICO_CREATURES_BATTLE_ENABLED: 'true',
    TICO_CREATURES_BATTLE_GROUPS: 'outro@g.us, Grupo@g.us',
  };
  assert.equal(obterAtivacao('battle', 'grupo@g.us', env), true);
  assert.equal(obterAtivacao('battle', 'fora@g.us', env), false);
  assert.equal(obterAtivacao('battle', 'grupo@s.whatsapp.net', env), false);
});

test('flag activa sem allowlist mantém a funcionalidade bloqueada', () => {
  const env = { TICO_CREATURES_TEAM_ENABLED: 'true', TICO_CREATURES_TEAM_GROUPS: ' ' };
  assert.equal(obterAtivacao('team', 'grupo@g.us', env), false);
  assert.equal(analisarConfiguracaoAtivacao(env).find(item => item.feature === 'team').status, 'BLOCKED');
});

test('entradas inválidas ou duplicadas invalidam toda a configuração da funcionalidade', () => {
  const envInvalido = {
    TICO_CREATURES_PROGRESS_ENABLED: 'true',
    TICO_CREATURES_PROGRESS_GROUPS: 'grupo@g.us,grupo@s.whatsapp.net',
  };
  const envDuplicado = {
    TICO_CREATURES_PROGRESS_ENABLED: 'true',
    TICO_CREATURES_PROGRESS_GROUPS: 'grupo@g.us, GRUPO@g.us',
  };
  assert.equal(obterAtivacao('progression', 'grupo@g.us', envInvalido), false);
  assert.equal(obterAtivacao('progression', 'grupo@g.us', envDuplicado), false);
});

test('nomes de funcionalidades desconhecidos são rejeitados', () => {
  assert.throws(() => obterAtivacao('unknown', 'grupo@g.us', {}), RangeError);
});
