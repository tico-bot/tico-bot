'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const GrupoConfig = require('./GrupoConfig');

test('sistema de XP/níveis começa desativado por padrão', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us' });
  assert.equal(config.xpAtivo, false);
});

test('fiscalização de atividade semanal começa desativada e com meta de 100 mensagens', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us' });
  assert.equal(config.atividadeSemanalAtiva, false);
  assert.equal(config.atividadeMinimaSemanal, 100);
});

test('meta semanal aceita apenas valores entre 1 e 10.000', () => {
  const invalida = new GrupoConfig({ idGrupo: '120363000000000000@g.us', atividadeMinimaSemanal: 10_001 });
  const valida = new GrupoConfig({ idGrupo: '120363000000000000@g.us', atividadeMinimaSemanal: 250 });
  assert.ok(invalida.validateSync()?.errors?.atividadeMinimaSemanal);
  assert.equal(valida.validateSync(), undefined);
});

test('actividade semanal guarda apenas a activação e a meta; Anti-Flood usa regras fixas', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us' });
  assert.equal(config.atividadeSemanalAtiva, false);
  assert.equal(config.atividadeMinimaSemanal, 100);
  assert.equal(config.atividadeLimiteFigurinhas, undefined);
  assert.equal(config.atividadeJanelaFigurinhasMinutos, undefined);
  assert.equal(config.atividadeJanelaRepeticaoSegundos, undefined);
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

test('modo de interface começa tradicional por padrão', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us' });
  assert.equal(config.modoInterface, 'tradicional');
});

test('modo de interface aceita somente tradicional ou interativo', () => {
  const interativo = new GrupoConfig({ idGrupo: '120363000000000000@g.us', modoInterface: 'interativo' });
  const tradicional = new GrupoConfig({ idGrupo: '120363000000000000@g.us', modoInterface: 'tradicional' });
  const invalido = new GrupoConfig({ idGrupo: '120363000000000000@g.us', modoInterface: 'automatico' });
  assert.equal(interativo.validateSync(), undefined);
  assert.equal(tradicional.validateSync(), undefined);
  assert.ok(invalido.validateSync()?.errors?.modoInterface);
});
