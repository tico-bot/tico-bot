'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const PropostaEmprego = require('../../../src/models/trabalho/PropostaEmprego');
const AfastamentoTrabalho = require('../../../src/models/trabalho/AfastamentoTrabalho');
const propostas = require('../../../src/repositories/trabalho');
const afastamentos = require('../../../src/repositories/trabalho/afastamento.repository');

const grupo = '120363000000000000@g.us';

test('referência de mensagem localiza a proposta apenas dentro do grupo', async t => {
  const documento = { _id: 'proposta-1', codigo: 'interno123' };
  let filtro;
  t.mock.method(PropostaEmprego, 'findOne', query => {
    filtro = query;
    return { lean: async () => documento };
  });

  const resultado = await propostas.buscarPropostaPorMensagem(grupo, 'MSG-TICO-1');

  assert.equal(resultado, documento);
  assert.deepEqual(filtro, { idGrupo: grupo, mensagemIds: 'MSG-TICO-1' });
});

test('referência da proposta é guardada com limite de dez mensagens', async t => {
  let chamada;
  t.mock.method(PropostaEmprego, 'updateOne', async (...args) => {
    chamada = args;
    return { modifiedCount: 1 };
  });

  await propostas.registrarMensagemProposta(grupo, 'proposta-1', 'MSG-TICO-2');

  assert.deepEqual(chamada[0], { _id: 'proposta-1', idGrupo: grupo });
  assert.deepEqual(chamada[1], {
    $push: { mensagemIds: { $each: ['MSG-TICO-2'], $slice: -10 } },
  });
});

test('referência de mensagem só localiza pedido de férias ainda pendente', async t => {
  const documento = { _id: 'afastamento-1', codigo: 'interno456' };
  let filtro;
  t.mock.method(AfastamentoTrabalho, 'findOne', query => {
    filtro = query;
    return { lean: async () => documento };
  });

  const resultado = await afastamentos.buscarAfastamentoPorMensagem(grupo, 'MSG-FERIAS-1');

  assert.equal(resultado, documento);
  assert.deepEqual(filtro, {
    idGrupo: grupo,
    mensagemIds: 'MSG-FERIAS-1',
    status: 'solicitado',
    controleAberto: true,
  });
});

test('referência do pedido de férias só é registrada enquanto continua pendente', async t => {
  let chamada;
  t.mock.method(AfastamentoTrabalho, 'updateOne', async (...args) => {
    chamada = args;
    return { modifiedCount: 1 };
  });

  await afastamentos.registrarMensagemAfastamento(grupo, 'afastamento-1', 'MSG-FERIAS-2');

  assert.deepEqual(chamada[0], {
    _id: 'afastamento-1',
    idGrupo: grupo,
    status: 'solicitado',
    controleAberto: true,
  });
  assert.deepEqual(chamada[1], {
    $push: { mensagemIds: { $each: ['MSG-FERIAS-2'], $slice: -10 } },
  });
});
