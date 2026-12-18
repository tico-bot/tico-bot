'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarFilhoService } = require('../../../src/services/familia').filho;

const GRUPO = '120363000000000101@g.us';
const A = '5511999999991@s.whatsapp.net';
const FILHO_ID = '507f1f77bcf86cd799439011';

function criarIdentidade() {
  const normalizarListaJids = values => [...new Set(
    (Array.isArray(values) ? values : [values]).filter(value =>
      typeof value === 'string' && value.includes('@')
    )
  )];
  return { normalizarListaJids };
}

test('FilhoService renomeia apenas um filho do responsável dentro do grupo', async () => {
  let chamada;
  const service = criarFilhoService({
    identidade: criarIdentidade(),
    filhoRepository: {
      async listarPorResponsavel() { return []; },
      async renomearPorResponsavel(args) {
        chamada = args;
        return { _id: FILHO_ID, nome: args.nome };
      },
    },
  });

  const resultado = await service.renomearFilho({
    idGrupo: GRUPO,
    identidades: [A],
    filhoId: FILHO_ID,
    novoNome: '  Luna  ',
  });

  assert.equal(resultado.status, 'renomeado');
  assert.equal(resultado.filho.nome, 'Luna');
  assert.deepEqual(chamada, {
    idGrupo: GRUPO,
    identidades: [A],
    filhoId: FILHO_ID,
    nome: 'Luna',
  });
});

test('FilhoService rejeita nome inválido antes de chamar o repositório', async () => {
  let chamadas = 0;
  const service = criarFilhoService({
    identidade: criarIdentidade(),
    filhoRepository: {
      async listarPorResponsavel() { return []; },
      async renomearPorResponsavel() {
        chamadas++;
        return null;
      },
    },
  });

  const vazio = await service.renomearFilho({
    idGrupo: GRUPO, identidades: [A], filhoId: FILHO_ID, novoNome: '   ',
  });
  const longo = await service.renomearFilho({
    idGrupo: GRUPO, identidades: [A], filhoId: FILHO_ID,
    novoNome: 'Nome demasiado longo para o limite actual',
  });

  assert.equal(vazio.status, 'nome_invalido');
  assert.equal(longo.motivo, 'nome-muito-longo');
  assert.equal(chamadas, 0);
});

test('FilhoService não permite renomear filho sem grupo ou identidade', async () => {
  const service = criarFilhoService({
    identidade: criarIdentidade(),
    filhoRepository: {
      async listarPorResponsavel() { return []; },
      async renomearPorResponsavel() { return null; },
    },
  });

  assert.equal((await service.renomearFilho({
    idGrupo: A, identidades: [A], filhoId: FILHO_ID, novoNome: 'Luna',
  })).status, 'grupo_invalido');

  assert.equal((await service.renomearFilho({
    idGrupo: GRUPO, identidades: [], filhoId: FILHO_ID, novoNome: 'Luna',
  })).status, 'participante_nao_identificado');
});
