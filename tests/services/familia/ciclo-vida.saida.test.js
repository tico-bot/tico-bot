'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  criarCicloVidaService,
} = require('../../../src/services/familia').cicloVida;

const GRUPO = '120363000000000101@g.us';
const A = '5511999999991@s.whatsapp.net';
const A_LID = '123456789012345@lid';
const BASE = new Date('2026-12-18T12:00:00.000Z');

function criarIdentidade() {
  const normalizarListaJids = valores => {
    const lista = Array.isArray(valores) ? valores : [valores];
    return [...new Set(lista.filter(value =>
      typeof value === 'string' && /@(s[.]whatsapp[.]net|lid)$/u.test(value)
    ))];
  };
  return {
    normalizarListaJids,
    async resolverIdentidadesJid(valores) {
      return normalizarListaJids(valores);
    },
    identidadesSeSobrepoem(a, b) {
      const conjunto = new Set(normalizarListaJids(a));
      return normalizarListaJids(b).some(id => conjunto.has(id));
    },
  };
}

function criarService(remover) {
  return criarCicloVidaService({
    filhoRepository: {
      async listarTodosParaCicloVida() { return []; },
      removerVinculosAdotivosDaPessoa: remover,
    },
    familiaService: { async verificarCasalAtivo() { return false; } },
    identidade: criarIdentidade(),
    now: () => BASE,
    scheduleInterval: () => true,
  });
}

test('saída de pessoa real encerra apenas os vínculos adoptivos no grupo de origem', async () => {
  let chamada;
  const service = criarService(async args => {
    chamada = args;
    return {
      filhos: [{ _id: 'adocao-1', nome: 'Caio' }],
      quantidadeRemovida: 1,
    };
  });

  const resultado = await service.tratarSaidaPessoaAdotada({
    idGrupo: GRUPO,
    identidades: [A, A_LID, A],
  });

  assert.deepEqual(chamada, {
    idGrupo: GRUPO,
    identidades: [A, A_LID],
  });
  assert.equal(resultado.quantidadeRemovida, 1);
  assert.equal(resultado.filhos[0].nome, 'Caio');
});

test('saída sem identidade confirmada não abre uma remoção ampla', async () => {
  let chamado = false;
  const service = criarService(async () => {
    chamado = true;
    return { filhos: [], quantidadeRemovida: 0 };
  });

  const resultado = await service.tratarSaidaPessoaAdotada({
    idGrupo: GRUPO,
    identidades: [],
  });

  assert.equal(chamado, false);
  assert.equal(resultado.quantidadeRemovida, 0);
});

test('saída exige um grupo válido', async () => {
  const service = criarService(async () => ({ filhos: [], quantidadeRemovida: 0 }));

  await assert.rejects(
    service.tratarSaidaPessoaAdotada({
      idGrupo: A,
      identidades: [A],
    }),
    /idGrupo válido/u
  );
});
