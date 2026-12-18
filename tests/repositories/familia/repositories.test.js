'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  criarFilhoRepository,
} = require('../../../src/repositories/familia/filho.repository');
const {
  criarAdocaoRepository,
} = require('../../../src/repositories/familia/adocao.repository');

const GRUPO = '120363000000000101@g.us';
const PAI_A = '5511999999991@s.whatsapp.net';
const PAI_B = '5511999999992@s.whatsapp.net';
const FILHO_ID = '507f1f77bcf86cd799439011';
const PEDIDO_ID = '607f1f77bcf86cd799439011';

function criarQuery(resultado) {
  const estado = { ordenacao: null, lean: false };
  const query = {
    sort(valor) {
      estado.ordenacao = valor;
      return query;
    },
    lean() {
      estado.lean = true;
      return query;
    },
    then(resolve, reject) {
      return Promise.resolve(resultado).then(resolve, reject);
    },
  };
  return { query, estado };
}

function criarFilhoModelFake() {
  const chamadas = { find: [], findOne: [], findOneAndUpdate: [], countDocuments: [], create: [], deleteMany: [] };
  const resultado = { _id: FILHO_ID, nome: 'Luna' };

  return {
    chamadas,
    find(filtro) {
      const item = criarQuery([resultado]);
      chamadas.find.push({ filtro, ...item });
      return item.query;
    },
    findOne(filtro) {
      const item = criarQuery(resultado);
      chamadas.findOne.push({ filtro, ...item });
      return item.query;
    },
    findOneAndUpdate(filtro, atualizacao, opcoes) {
      chamadas.findOneAndUpdate.push({ filtro, atualizacao, opcoes });
      const item = criarQuery(resultado);
      return item.query;
    },
    async countDocuments(filtro) {
      chamadas.countDocuments.push(filtro);
      return 2;
    },
    async create(dados) {
      chamadas.create.push(dados);
      return { ...dados, _id: FILHO_ID };
    },
    async deleteMany(filtro) {
      chamadas.deleteMany.push(filtro);
      return { deletedCount: 1 };
    },
  };
}

function criarAdocaoModelFake() {
  const chamadas = { find: [], findOne: [], findOneAndUpdate: [], create: [] };
  const resultado = { _id: PEDIDO_ID, status: 'processando' };

  return {
    chamadas,
    find(filtro) {
      const item = criarQuery([resultado]);
      chamadas.find.push({ filtro, ...item });
      return item.query;
    },
    findOne(filtro) {
      const item = criarQuery(resultado);
      chamadas.findOne.push({ filtro, ...item });
      return item.query;
    },
    async findOneAndUpdate(filtro, atualizacao, opcoes) {
      chamadas.findOneAndUpdate.push({ filtro, atualizacao, opcoes });
      return resultado;
    },
    async create(dados) {
      chamadas.create.push(dados);
      return { ...dados, _id: PEDIDO_ID };
    },
  };
}

test('FilhoRepository consulta sempre por grupo e por todas as identidades do responsável', async () => {
  const model = criarFilhoModelFake();
  const repository = criarFilhoRepository({ Filho: model });

  const resultado = await repository.listarPorResponsavel({
    idGrupo: GRUPO,
    identidades: [PAI_A, PAI_B],
    lean: true,
  });

  assert.equal(resultado.length, 1);
  assert.equal(model.chamadas.find.length, 1);
  const chamada = model.chamadas.find[0];
  assert.equal(chamada.filtro.idGrupo, GRUPO);
  assert.deepEqual(chamada.filtro.$or, [
    { jidA: { $in: [PAI_A, PAI_B] } },
    { jidB: { $in: [PAI_A, PAI_B] } },
  ]);
  assert.deepEqual(chamada.estado.ordenacao, { nascidoEm: 1 });
  assert.equal(chamada.estado.lean, true);
});

test('FilhoRepository não executa consulta ampla quando grupo ou identidades faltam', async () => {
  const model = criarFilhoModelFake();
  const repository = criarFilhoRepository({ Filho: model });

  assert.deepEqual(await repository.listarPorResponsavel({
    idGrupo: GRUPO,
    identidades: [],
  }), []);
  assert.deepEqual(await repository.listarPorCasal({
    idGrupo: 'não-é-grupo',
    identidadesA: [PAI_A],
    identidadesB: [PAI_B],
  }), []);
  assert.equal(await repository.contarPorCasal({
    idGrupo: GRUPO,
    identidadesA: [],
    identidadesB: [PAI_B],
  }), 0);
  assert.equal(await repository.buscarPrimeiroDoentePorResponsavel({
    idGrupo: GRUPO,
    identidades: [],
  }), null);

  assert.equal(model.chamadas.find.length, 0);
  assert.equal(model.chamadas.findOne.length, 0);
  assert.equal(model.chamadas.countDocuments.length, 0);
});

test('FilhoRepository centraliza contagem e pesquisas de adopção com escopo de grupo', async () => {
  const model = criarFilhoModelFake();
  const repository = criarFilhoRepository({ Filho: model });

  assert.equal(await repository.contarPorCasal({
    idGrupo: GRUPO,
    identidadesA: [PAI_A],
    identidadesB: [PAI_B],
  }), 2);

  const filhoAdotado = await repository.buscarPessoaAdotada({
    idGrupo: GRUPO,
    identidades: [PAI_A],
    excluirSolicitacaoId: PEDIDO_ID,
  });
  assert.equal(filhoAdotado._id, FILHO_ID);
  assert.deepEqual(model.chamadas.findOne[0].filtro, {
    idGrupo: GRUPO,
    adotadoUsuarioId: { $in: [PAI_A] },
    adocaoSolicitacaoId: { $ne: PEDIDO_ID },
  });
});

test('FilhoRepository lista todos os vínculos adoptivos da pessoa dentro do grupo', async () => {
  const model = criarFilhoModelFake();
  const repository = criarFilhoRepository({ Filho: model });

  const familias = await repository.listarPorPessoaAdotada({
    idGrupo: GRUPO,
    identidades: [PAI_A, PAI_B],
    ordem: 'adocao',
  });

  assert.equal(familias.length, 1);
  assert.deepEqual(model.chamadas.find[0].filtro, {
    idGrupo: GRUPO,
    adotadoUsuarioId: { $in: [PAI_A, PAI_B] },
  });
  assert.deepEqual(model.chamadas.find[0].estado.ordenacao, { adotadoEm: 1 });
});

test('FilhoRepository recupera filho por pedido e valida grupo ao criar', async () => {
  const model = criarFilhoModelFake();
  const repository = criarFilhoRepository({ Filho: model });

  const filhoPorId = await repository.buscarPorId({
    idGrupo: GRUPO,
    filhoId: FILHO_ID,
  });
  assert.equal(filhoPorId._id, FILHO_ID);
  assert.deepEqual(model.chamadas.findOne[0].filtro, {
    idGrupo: GRUPO,
    _id: FILHO_ID,
  });

  const filho = await repository.buscarPorSolicitacao({
    idGrupo: GRUPO,
    solicitacaoId: PEDIDO_ID,
  });
  assert.equal(filho._id, FILHO_ID);
  assert.deepEqual(model.chamadas.findOne[1].filtro, {
    idGrupo: GRUPO,
    adocaoSolicitacaoId: PEDIDO_ID,
  });

  const novo = await repository.criar({
    idGrupo: GRUPO,
    jidA: PAI_A,
    jidB: PAI_B,
    nome: 'Nina',
  });
  assert.equal(novo._id, FILHO_ID);
  assert.equal(model.chamadas.create.length, 1);
  await assert.rejects(
    repository.criar({ idGrupo: 'privado@s.whatsapp.net' }),
    /idGrupo válido/u
  );
});

test('FilhoRepository lista documentos para o ciclo de vida sem alterar o filtro global', async () => {
  const model = criarFilhoModelFake();
  const repository = criarFilhoRepository({ Filho: model });

  const filhos = await repository.listarTodosParaCicloVida({ lean: false });

  assert.equal(filhos.length, 1);
  assert.deepEqual(model.chamadas.find[0].filtro, {});
  assert.equal(model.chamadas.find[0].estado.lean, false);
});

test('FilhoRepository remove apenas vínculos de pessoa adoptada no grupo de origem', async () => {
  const model = criarFilhoModelFake();
  const repository = criarFilhoRepository({ Filho: model });

  const resultado = await repository.removerVinculosAdotivosDaPessoa({
    idGrupo: GRUPO,
    identidades: [PAI_A, '123456789012345@lid'],
  });

  assert.equal(resultado.quantidadeRemovida, 1);
  assert.equal(resultado.filhos.length, 1);
  const filtro = {
    idGrupo: GRUPO,
    adotado: true,
    adotadoUsuarioId: { $in: [PAI_A, '123456789012345@lid'] },
  };
  assert.deepEqual(model.chamadas.find[0].filtro, filtro);
  assert.deepEqual(model.chamadas.deleteMany[0], filtro);
});

test('FilhoRepository não remove vínculos quando a identidade ou o grupo faltam', async () => {
  const model = criarFilhoModelFake();
  const repository = criarFilhoRepository({ Filho: model });

  assert.deepEqual(
    await repository.removerVinculosAdotivosDaPessoa({ idGrupo: GRUPO, identidades: [] }),
    { filhos: [], quantidadeRemovida: 0 }
  );
  assert.deepEqual(
    await repository.removerVinculosAdotivosDaPessoa({ idGrupo: 'privado@s.whatsapp.net', identidades: [PAI_A] }),
    { filhos: [], quantidadeRemovida: 0 }
  );
  assert.equal(model.chamadas.find.length, 0);
  assert.equal(model.chamadas.deleteMany.length, 0);
});

test('AdocaoRepository lista consentimentos apenas do grupo e em ordem de criação', async () => {
  const model = criarAdocaoModelFake();
  const repository = criarAdocaoRepository({ AdocaoSolicitacao: model });

  const pedidos = await repository.listarConsentimentosPendentes({
    idGrupo: GRUPO,
    identidades: [PAI_A],
  });

  assert.equal(pedidos.length, 1);
  const chamada = model.chamadas.find[0];
  assert.deepEqual(chamada.filtro, {
    idGrupo: GRUPO,
    adotadoUsuarioId: { $in: [PAI_A] },
    status: 'processando',
    aguardandoAdotado: true,
  });
  assert.deepEqual(chamada.estado.ordenacao, { createdAt: 1 });
  assert.equal(chamada.estado.lean, true);
});

test('AdocaoRepository localiza somente pedidos activos do casal', async () => {
  const model = criarAdocaoModelFake();
  const repository = criarAdocaoRepository({ AdocaoSolicitacao: model });

  const pedido = await repository.buscarPedidoAtivoDoCasal({
    idGrupo: GRUPO,
    chaveCasal: [PAI_A, PAI_B].sort().join('|'),
    identidadesA: [PAI_A, '123456789012345@lid'],
    identidadesB: [PAI_B],
  });

  assert.equal(pedido._id, PEDIDO_ID);
  assert.deepEqual(model.chamadas.findOne[0].filtro, {
    idGrupo: GRUPO,
    status: { $in: ['pendente', 'processando'] },
    $or: [
      { chaveCasal: [PAI_A, PAI_B].sort().join('|') },
      {
        solicitanteId: { $in: [PAI_A, '123456789012345@lid'] },
        parceiroId: { $in: [PAI_B] },
      },
      {
        solicitanteId: { $in: [PAI_B] },
        parceiroId: { $in: [PAI_A, '123456789012345@lid'] },
      },
    ],
  });
});

test('AdocaoRepository aplica transição condicional atómica e não permite sobrescrever a identidade da consulta', async () => {
  const model = criarAdocaoModelFake();
  const repository = criarAdocaoRepository({ AdocaoSolicitacao: model });

  await repository.atualizarEstadoCondicional({
    idGrupo: GRUPO,
    pedidoId: PEDIDO_ID,
    estadoEsperado: 'processando',
    estadoNovo: 'aceita',
    restricoes: {
      status: 'pendente',
      expiresAt: { $gt: new Date('2026-12-18T12:00:00.000Z') },
    },
    campos: { aguardandoAdotado: false, filhoId: FILHO_ID },
  });

  const chamada = model.chamadas.findOneAndUpdate[0];
  assert.equal(chamada.filtro.idGrupo, GRUPO);
  assert.equal(chamada.filtro._id, PEDIDO_ID);
  assert.equal(chamada.filtro.status, 'processando');
  assert.deepEqual(chamada.filtro.expiresAt, { $gt: new Date('2026-12-18T12:00:00.000Z') });
  assert.deepEqual(chamada.atualizacao, {
    $set: {
      aguardandoAdotado: false,
      filhoId: FILHO_ID,
      status: 'aceita',
    },
  });
  assert.equal(chamada.opcoes.returnDocument, 'after');
  assert.equal(chamada.opcoes.runValidators, true);

  await assert.rejects(repository.atualizarEstadoCondicional({
    idGrupo: GRUPO,
    pedidoId: PEDIDO_ID,
    estadoEsperado: 'inexistente',
    estadoNovo: 'aceita',
  }), /Estado de adoção inválido/u);

  await assert.rejects(repository.atualizarEstadoCondicional({
    idGrupo: GRUPO,
    pedidoId: PEDIDO_ID,
    estadoEsperado: 'processando',
    estadoNovo: 'aceita',
    campos: { idGrupo: 'outro-grupo@g.us' },
  }), /Campo não permitido/u);
});
