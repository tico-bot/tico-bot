'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const FazendaGrupo = require('../../src/models/FazendaGrupo');

test('uma fazenda nova recebe três canteiros vazios, ordenados', () => {
  const fazenda = new FazendaGrupo({
    idWhatsApp: '5511999999999@s.whatsapp.net',
    idGrupo: '120363000000000000@g.us',
  });
  assert.equal(fazenda.canteiros.length, 3);
  assert.deepEqual(fazenda.canteiros.map(canteiro => canteiro.numero), [1, 2, 3]);
  assert.ok(fazenda.canteiros.every(canteiro => canteiro.estado === 'vazio'));
  assert.ok(fazenda.sementes instanceof Map);
  assert.equal(fazenda.sementes.size, 0);
});

test('cada canteiro guarda snapshot do plantio e identificador de colheita', () => {
  const fazenda = new FazendaGrupo({
    idWhatsApp: '5511999999999@s.whatsapp.net',
    idGrupo: '120363000000000000@g.us',
    canteiros: [{
      numero: 1,
      estado: 'plantado',
      plantioId: 'plantio-teste-1',
      culturaKey: 'milho',
      plantadaEm: new Date('2026-12-26T10:00:00Z'),
      maturacaoEm: new Date('2026-12-26T10:50:00Z'),
      custoSementes: 80,
      recompensaBruta: 220,
      xpRecompensa: 14,
    }, { numero: 2, estado: 'vazio' }, { numero: 3, estado: 'vazio' }],
  });
  const canteiro = fazenda.canteiros[0];
  assert.equal(canteiro.plantioId, 'plantio-teste-1');
  assert.equal(canteiro.culturaKey, 'milho');
  assert.equal(canteiro.recompensaBruta, 220);
  assert.equal(canteiro.estado, 'plantado');
});

test('índice único impede duplicar a mesma fazenda por utilizador e grupo', () => {
  const indices = FazendaGrupo.schema.indexes();
  assert.ok(indices.some(([campos, opcoes]) =>
    campos.idWhatsApp === 1 && campos.idGrupo === 1 && opcoes.unique === true
  ));
});

test('modelo aceita somente os estados definidos para os canteiros', () => {
  const estados = FazendaGrupo.schema.path('canteiros').schema.path('estado').enumValues;
  assert.deepEqual(estados, ['vazio', 'plantado', 'colhendo']);
});


test('índice composto de aliases impede duas fazendas para a mesma identidade no grupo', () => {
  const indices = FazendaGrupo.schema.indexes();
  assert.ok(indices.some(([campos, opcoes]) =>
    campos.idGrupo === 1 && campos.aliasesIdentidade === 1 && opcoes.unique === true
  ));
});
