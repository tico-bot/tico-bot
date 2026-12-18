'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarFamiliaService } = require('../../../src/services/familia').familia;

const GRUPO = '120363000000000101@g.us';
const A = '5511999999991@s.whatsapp.net';
const A_LID = '123456789012345@lid';
const B = '5511999999992@s.whatsapp.net';
const C = '5511999999993@s.whatsapp.net';

function normalizarListaJids(valores) {
  const lista = Array.isArray(valores) ? valores : [valores];
  return [...new Set(lista.filter(value =>
    typeof value === 'string' && /@(s[.]whatsapp[.]net|lid)$/u.test(value)
  ))];
}

function criarIdentidade(aliases = {}) {
  return {
    normalizarListaJids,
    identidadesSeSobrepoem(idsA, idsB) {
      const a = new Set(normalizarListaJids(idsA));
      return normalizarListaJids(idsB).some(id => a.has(id));
    },
    async resolverIdentidadesJid(ids) {
      const principal = normalizarListaJids(ids)[0];
      return normalizarListaJids(aliases[principal] || [principal]);
    },
    async resolverIdentidadesRemetente(msg) {
      return normalizarListaJids([msg?.key?.participant]);
    },
  };
}

function criarService({ identidade = criarIdentidade(), rel = { idGrupo: GRUPO, jidA: A, jidB: B } } = {}) {
  return criarFamiliaService({
    filhoRepository: {
      async listarPorResponsavel() { return []; },
      async listarPorCasal() { return []; },
      async listarPorPessoaAdotada() { return []; },
    },
    identidade,
    findRelByJid: async () => rel ? {
      key: GRUPO + '|' + rel.jidA + '|' + rel.jidB,
      rel: { ...rel, tipo: 'casamento' },
    } : null,
  });
}

test('FamiliaService confirma que o casal dos responsáveis continua junto', async () => {
  const service = criarService();

  assert.equal(await service.verificarCasalAtivo({
    idGrupo: GRUPO,
    identidadesA: [A],
    identidadesB: [B],
    relacionamentos: new Map(),
  }), true);
});

test('FamiliaService reconhece casal activo independentemente da ordem e dos aliases PN/LID', async () => {
  const identidade = criarIdentidade({
    [A]: [A, A_LID],
    [A_LID]: [A_LID, A],
  });
  const service = criarService({ identidade });

  assert.equal(await service.verificarCasalAtivo({
    idGrupo: GRUPO,
    identidadesA: [B],
    identidadesB: [A_LID],
    relacionamentos: new Map(),
  }), true);
});

test('FamiliaService não considera activo um relacionamento com outros responsáveis', async () => {
  const service = criarService();

  assert.equal(await service.verificarCasalAtivo({
    idGrupo: GRUPO,
    identidadesA: [A],
    identidadesB: [C],
    relacionamentos: new Map(),
  }), false);
});

test('FamiliaService rejeita estado de relacionamento ausente ao verificar guarda', async () => {
  const service = criarService();

  await assert.rejects(
    service.verificarCasalAtivo({
      idGrupo: GRUPO,
      identidadesA: [A],
      identidadesB: [B],
    }),
    /estado actual de relacionamentos/u
  );
});
