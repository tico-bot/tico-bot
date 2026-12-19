'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CARGOS_BASE,
  EMPRESAS_SISTEMA,
  agruparCargos,
  listarCargosPorNivel,
  resolverCargo,
  obterSalarioMedioLegado,
} = require('../../../src/config/trabalho');

test('o catálogo preserva as 35 profissões e os cinco níveis históricos', () => {
  assert.equal(CARGOS_BASE.length, 35);
  assert.deepEqual(agruparCargos().map(grupo => grupo.cargos.length), [7, 7, 7, 7, 7]);
  assert.deepEqual(agruparCargos().map(grupo => grupo.nivelMin), [1, 10, 25, 45, 70]);
});

test('o catálogo resolve cargos por slug e nome, mesmo com acentos', () => {
  assert.equal(resolverCargo('desenvolvedor_ti').slug, 'desenvolvedor_ti');
  assert.equal(resolverCargo('Desenvolvedor de Software').slug, 'desenvolvedor_ti');
  assert.equal(resolverCargo('Mecânico Chefe').slug, 'mecanico_chefe');
  assert.equal(resolverCargo('cargo que não existe'), null);
});

test('a listagem por nível respeita o nível mínimo de cada tier', () => {
  assert.equal(listarCargosPorNivel(1).length, 7);
  assert.equal(listarCargosPorNivel(10).length, 14);
  assert.equal(listarCargosPorNivel(25).length, 21);
  assert.equal(listarCargosPorNivel(45).length, 28);
  assert.equal(listarCargosPorNivel(70).length, 35);
});

test('a conversão de salário legado conserva a média da faixa original', () => {
  assert.equal(obterSalarioMedioLegado('entregador_pizza'), 600);
  assert.equal(obterSalarioMedioLegado('vendedor_loja'), 2250);
  assert.equal(obterSalarioMedioLegado('desenvolvedor_ti'), 6500);
  assert.equal(obterSalarioMedioLegado('gerente_loja'), 14000);
  assert.equal(obterSalarioMedioLegado('ceo_executivo'), 33500);
  assert.equal(obterSalarioMedioLegado('desconhecido'), 0);
});

test('o catálogo mantém cinco empresas parceiras e vinte vagas únicas', () => {
  assert.equal(EMPRESAS_SISTEMA.length, 5);
  assert.equal(EMPRESAS_SISTEMA.reduce((total, empresa) => total + empresa.vagas.length, 0), 20);
  const codigos = EMPRESAS_SISTEMA.flatMap(empresa => empresa.vagas.map(vaga => vaga.codigo));
  assert.equal(new Set(codigos).size, 20);
  assert.ok(EMPRESAS_SISTEMA.every(empresa => empresa.vagas.every(vaga =>
    Number.isSafeInteger(vaga.salarioPorTurno) && vaga.salarioPorTurno > 0,
  )));
});
