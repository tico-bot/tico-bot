'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const GrupoConfig = require('../../src/models/GrupoConfig');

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
    antiFloodJanelaMs: 60_001,
  });
  const erro = config.validateSync();
  assert.ok(erro?.errors?.slowModeSegundos, 'Slow Mode deve limitar até 3.600 segundos');
  assert.ok(erro?.errors?.antiFloodLimite, 'Anti-Flood deve limitar até 50 mensagens');
  assert.ok(erro?.errors?.antiFloodJanelaMs, 'Anti-Flood deve limitar a janela até 60 segundos');
});

test('modelo aceita os limites máximos documentados', () => {
  const config = new GrupoConfig({
    idGrupo: '120363000000000000@g.us',
    slowModeSegundos: 3600,
    antiFloodLimite: 50,
    antiFloodJanelaMs: 60_000,
  });
  assert.equal(config.validateSync(), undefined);
});

test('modo de interface começa interativo por padrão', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us' });
  assert.equal(config.modoInterface, 'interativo');
});

test('fiscalização de figurinhas banidas começa activa por padrão', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us' });
  assert.equal(config.figurinhaBanidaAtiva, true);
});

test('fiscalização de figurinhas pode ser desligada sem alterar a consequência', () => {
  const config = new GrupoConfig({
    idGrupo: '120363000000000000@g.us',
    figurinhaBanidaAtiva: false,
    figurinhaBanidaConsequencia: 'banimento',
  });
  assert.equal(config.figurinhaBanidaAtiva, false);
  assert.equal(config.figurinhaBanidaConsequencia, 'banimento');
});

test('consequência de figurinha banida começa em advertência por padrão', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us' });
  assert.equal(config.figurinhaBanidaConsequencia, 'advertencia');
});

test('consequência de figurinha aceita apenas advertência ou banimento', () => {
  const advertencia = new GrupoConfig({ idGrupo: '120363000000000000@g.us', figurinhaBanidaConsequencia: 'advertencia' });
  const banimento = new GrupoConfig({ idGrupo: '120363000000000000@g.us', figurinhaBanidaConsequencia: 'banimento' });
  const invalida = new GrupoConfig({ idGrupo: '120363000000000000@g.us', figurinhaBanidaConsequencia: 'silenciar' });
  assert.equal(advertencia.validateSync(), undefined);
  assert.equal(banimento.validateSync(), undefined);
  assert.ok(invalida.validateSync()?.errors?.figurinhaBanidaConsequencia);
});

test('modo de interface aceita somente a opção interativa', () => {
  const interativo = new GrupoConfig({ idGrupo: '120363000000000000@g.us', modoInterface: 'interativo' });
  const tradicional = new GrupoConfig({ idGrupo: '120363000000000000@g.us', modoInterface: 'tradicional' });
  const invalido = new GrupoConfig({ idGrupo: '120363000000000000@g.us', modoInterface: 'automatico' });
  assert.equal(interativo.validateSync(), undefined);
  assert.ok(tradicional.validateSync()?.errors?.modoInterface);
  assert.ok(invalido.validateSync()?.errors?.modoInterface);
});

test('novos filtros de conteúdo começam desativados e com consequência adv del', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us' });
  const fields = [
    'antiPalavra', 'antiVideo', 'antiImg', 'antiAudio', 'antiDoc',
    'antiContato', 'antiSticker', 'antiLoc', 'antiCatalogo', 'antiStatusGrupo',
  ];
  for (const field of fields) {
    assert.equal(config[field + 'Ativo'], false, field + ' começa desativado');
    assert.equal(config[field + 'Mode'], 'adv_del', field + ' usa adv del por padrão');
  }
  assert.deepEqual(config.antiPalavrasProibidas, []);
});

test('o Anti-Palavrão persiste apenas uma lista de palavras por grupo', () => {
  const config = new GrupoConfig({
    idGrupo: '120363000000000000@g.us',
    antiPalavraAtivo: true,
    antiPalavrasProibidas: ['palavrao', 'ofensa'],
  });
  assert.equal(config.antiPalavraAtivo, true);
  assert.deepEqual(config.antiPalavrasProibidas, ['palavrao', 'ofensa']);
  assert.equal(config.validateSync(), undefined);
});


test('moderadores do Tico começam vazios e guardam PN/LID separadamente', () => {
  const config = new GrupoConfig({ idGrupo: '120363000000000000@g.us' });
  assert.deepEqual(config.moderadores, []);

  const comModeradores = new GrupoConfig({
    idGrupo: '120363000000000000@g.us',
    moderadores: [
      '5511999999999@s.whatsapp.net',
      '123456789012345@lid',
    ],
  });
  assert.deepEqual(comModeradores.moderadores, [
    '5511999999999@s.whatsapp.net',
    '123456789012345@lid',
  ]);
  assert.equal(comModeradores.validateSync(), undefined);
});
