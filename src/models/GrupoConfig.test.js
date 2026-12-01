'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const GrupoConfig = require('./GrupoConfig');

test('sistema de XP/níveis começa desativado por padrão', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us' });
  assert.equal(config.xpAtivo, false);
});

test('configuração de XP explicitamente ativada é mantida como ativa', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us', xpAtivo: true });
  assert.equal(config.xpAtivo, true);
});

test('Slow Mode e Anti-Flood mantêm limites padrão válidos', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us' });
  assert.equal(config.slowModeSegundos, 30);
  assert.equal(config.antiFloodLimite, 5);
  assert.equal(config.antiFloodJanelaMs, 10_000);
  assert.equal(config.slowModeAtivo, false);
  assert.equal(config.antiFloodAtivo, false);
});

test('modelo rejeita limites de Slow Mode e Anti-Flood fora dos intervalos aceitos', () => {
  const config = new GrupoConfig({
    idGrupo: '120363000000000000@g.us',
    slowModeSegundos: 3601,
    antiFloodLimite: 51,
    antiFloodJanelaMs: 86_400_001,
  });
  const erro = config.validateSync();
  assert.ok(erro?.errors?.slowModeSegundos, 'Slow Mode deve limitar até 3.600 segundos');
  assert.ok(erro?.errors?.antiFloodLimite, 'Anti-Flood deve limitar até 50 mensagens');
  assert.ok(erro?.errors?.antiFloodJanelaMs, 'Anti-Flood deve limitar a janela até 24 horas');
});

test('modelo aceita os limites máximos documentados', () => {
  const config = new GrupoConfig({
    idGrupo: '120363000000000000@g.us',
    slowModeSegundos: 3600,
    antiFloodLimite: 50,
    antiFloodJanelaMs: 86_400_000,
  });
  assert.equal(config.validateSync(), undefined);
});
