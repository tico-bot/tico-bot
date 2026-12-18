'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarCuidadosService } = require('../../../src/services/familia').cuidados;

const GRUPO = '120363000000000101@g.us';
const A = '5511999999991@s.whatsapp.net';
const B = '5511999999992@s.whatsapp.net';
const AGORA = new Date('2026-12-18T16:00:00.000Z');
const COOLDOWN = 20 * 60 * 60 * 1000;

function criarIdentidade(ids = [A]) {
  return {
    async resolverIdentidadesRemetente() { return ids; },
    identidadesSeSobrepoem(a, b) {
      return a.some(id => b.includes(id));
    },
  };
}

function criarFilho(id, overrides = {}) {
  return {
    _id: id,
    idGrupo: GRUPO,
    jidA: A,
    jidB: B,
    felicidade: 80,
    fome: 70,
    sono: 60,
    alegria: 50,
    ultimoCuidado: null,
    ...overrides,
  };
}

function criarFixture({
  filhos = [],
  guardaPorId = {},
  updatesPorId = {},
  cicloErroPorId = {},
} = {}) {
  const chamadas = { listar: [], atualizarAtributos: [], atualizarGuarda: [], aplicar: [], buscar: [] };
  const repositorio = {
    async listarPorResponsavel(args) {
      chamadas.listar.push(args);
      return filhos;
    },
    async aplicarCuidadoAtomico(args) {
      chamadas.aplicar.push(args);
      return updatesPorId[args.filhoId] || null;
    },
    async buscarPorId(args) {
      chamadas.buscar.push(args);
      return filhos.find(filho => filho._id === args.filhoId) || null;
    },
  };
  const cicloVida = {
    async atualizarAtributosFilho(filho) {
      chamadas.atualizarAtributos.push(filho._id);
      if (cicloErroPorId[filho._id]) throw new Error(cicloErroPorId[filho._id]);
    },
    async atualizarGuarda(filho) {
      chamadas.atualizarGuarda.push(filho._id);
      return guardaPorId[filho._id] ?? null;
    },
  };
  const service = criarCuidadosService({
    filhoRepository: repositorio,
    cicloVidaService: cicloVida,
    identidade: criarIdentidade(),
    now: () => new Date(AGORA),
  });
  return { service, chamadas, repositorio };
}

test('cuidado aplica recuperação aos filhos elegíveis e preserva o cooldown de vinte horas', async () => {
  const primeiro = criarFilho('filho-1');
  const segundo = criarFilho('filho-2');
  const atualizado1 = { ...primeiro, felicidade: 100, fome: 95, sono: 80, alegria: 70 };
  const atualizado2 = { ...segundo, felicidade: 100, fome: 95, sono: 80, alegria: 70 };
  const fixture = criarFixture({
    filhos: [primeiro, segundo],
    updatesPorId: {
      'filho-1': atualizado1,
      'filho-2': atualizado2,
    },
  });

  const resultado = await fixture.service.cuidarFilhos({
    idGrupo: GRUPO,
    msg: { key: { participant: A } },
    relacionamentos: new Map(),
  });

  assert.equal(resultado.status, 'concluido');
  assert.equal(resultado.aplicados, 2);
  assert.equal(resultado.bloqueados, 0);
  assert.equal(fixture.chamadas.aplicar.length, 2);
  assert.deepEqual(
    fixture.chamadas.aplicar.map(item => ({
      idGrupo: item.idGrupo,
      filhoId: item.filhoId,
      identidades: item.identidades,
      agora: item.agora,
      cooldownMs: item.cooldownMs,
    })),
    [1, 2].map(n => ({
      idGrupo: GRUPO,
      filhoId: 'filho-' + n,
      identidades: [A],
      agora: AGORA,
      cooldownMs: COOLDOWN,
    }))
  );
  assert.deepEqual(fixture.chamadas.atualizarAtributos, ['filho-1', 'filho-2']);
  assert.deepEqual(fixture.chamadas.atualizarGuarda, ['filho-1', 'filho-2']);
});

test('cuidado respeita guarda do outro responsável e não tenta actualizar o filho', async () => {
  const filho = criarFilho('filho-1');
  const fixture = criarFixture({
    filhos: [filho],
    guardaPorId: { 'filho-1': B },
  });

  const resultado = await fixture.service.cuidarFilhos({
    idGrupo: GRUPO,
    msg: { key: { participant: A } },
    relacionamentos: new Map(),
  });

  assert.equal(resultado.status, 'nenhum_cuidado_disponivel');
  assert.equal(resultado.resultados[0].status, 'guarda_de_outro_responsavel');
  assert.equal(fixture.chamadas.aplicar.length, 0);
});

test('cuidado informa cooldown quando a actualização atómica não consegue reservar o filho', async () => {
  const ultimoCuidado = new Date(AGORA.getTime() - 5 * 60 * 60 * 1000);
  const filho = criarFilho('filho-1', { ultimoCuidado });
  const fixture = criarFixture({ filhos: [filho] });

  const resultado = await fixture.service.cuidarFilhos({
    idGrupo: GRUPO,
    msg: { key: { participant: A } },
    relacionamentos: new Map(),
  });

  assert.equal(resultado.resultados[0].status, 'cooldown');
  assert.equal(resultado.resultados[0].restanteMs, 15 * 60 * 60 * 1000);
  assert.equal(fixture.chamadas.aplicar.length, 1);
  assert.equal(fixture.chamadas.buscar.length, 1);
});

test('cuidado não executa consulta ampla sem identidade do remetente', async () => {
  const service = criarCuidadosService({
    filhoRepository: {
      async listarPorResponsavel() { throw new Error('não deve consultar'); },
      async aplicarCuidadoAtomico() { return null; },
      async buscarPorId() { return null; },
    },
    cicloVidaService: {
      async atualizarAtributosFilho() {},
      async atualizarGuarda() { return null; },
    },
    identidade: criarIdentidade([]),
  });

  const resultado = await service.cuidarFilhos({
    idGrupo: GRUPO,
    msg: {},
    relacionamentos: new Map(),
  });

  assert.equal(resultado.status, 'participante_nao_identificado');
  assert.deepEqual(resultado.resultados, []);
});

test('a falha de um filho não impede o cuidado dos restantes', async () => {
  const primeiro = criarFilho('filho-1');
  const segundo = criarFilho('filho-2');
  const fixture = criarFixture({
    filhos: [primeiro, segundo],
    cicloErroPorId: { 'filho-1': 'Mongo intermitente' },
    updatesPorId: { 'filho-2': segundo },
  });

  const resultado = await fixture.service.cuidarFilhos({
    idGrupo: GRUPO,
    msg: { key: { participant: A } },
    relacionamentos: new Map(),
  });

  assert.equal(resultado.aplicados, 1);
  assert.equal(resultado.bloqueados, 1);
  assert.equal(resultado.resultados[0].status, 'falha');
  assert.equal(resultado.resultados[1].status, 'cuidado_aplicado');
  assert.equal(fixture.chamadas.aplicar.length, 1);
});

test('grupo inválido é rejeitado antes de consultar filhos', async () => {
  const fixture = criarFixture({ filhos: [criarFilho('filho-1')] });

  await assert.rejects(
    fixture.service.cuidarFilhos({
      idGrupo: A,
      msg: { key: { participant: A } },
      relacionamentos: new Map(),
    }),
    /idGrupo válido/u
  );
  assert.equal(fixture.chamadas.listar.length, 0);
});
