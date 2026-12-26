'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const RepublicaEstado = require('../../../src/models/RepublicaEstado');
const RepublicaLancamento = require('../../../src/models/RepublicaLancamento');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const economia = require('../../../src/handlers/republica/economia');
const { ALOCACAO, calcularArrecadacao, calcularIrpfProgressivo, criarRequestIdImposto } = economia;

test('o Tesouro divide receitas nos cinco fundos sem criar ou perder Pratas', () => {
  assert.deepEqual(calcularArrecadacao(1000), {
    bolsaFamilia: 400,
    licencaParental: 200,
    eventos: 150,
    desenvolvimento: 100,
    reserva: 150,
  });
  for (const valor of [0, 1, 7, 99, 1000, 123456]) {
    const partes = calcularArrecadacao(valor);
    assert.equal(Object.values(partes).reduce((a, b) => a + b, 0), valor);
  }
  assert.equal(Object.values(ALOCACAO).reduce((a, b) => a + b, 0), 100);
  assert.deepEqual(calcularArrecadacao(1), {
    bolsaFamilia: 1, licencaParental: 0, eventos: 0, desenvolvimento: 0, reserva: 0,
  });
  assert.deepEqual(calcularArrecadacao(2), {
    bolsaFamilia: 1, licencaParental: 1, eventos: 0, desenvolvimento: 0, reserva: 0,
  });
});

test('arrecadação mantém registo e distribuição no Tesouro sem suporte a transações', async t => {
  const atualizacoes = [];
  let lancamentoCriado;
  const session = {
    withTransaction: async () => {
      throw new Error('Transaction numbers are only allowed on a replica set member or mongos');
    },
    endSession: async () => {},
  };

  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(GrupoConfig, 'findOne', () => ({
    select: () => ({ lean: async () => ({ republicaAtivo: false }) }),
  }));
  let tentouActivarPolitica = false;
  t.mock.method(GrupoConfig, 'findOneAndUpdate', async () => {
    tentouActivarPolitica = true;
    throw new Error('A arrecadação não pode ligar o Modo República.');
  });
  t.mock.method(RepublicaLancamento, 'findOne', () => ({ lean: async () => null }));
  t.mock.method(RepublicaEstado, 'updateOne', async (filtro, update, options) => {
    atualizacoes.push({ filtro, update, options });
    return { acknowledged: true };
  });
  t.mock.method(RepublicaLancamento, 'create', async documentos => {
    lancamentoCriado = documentos[0];
    return [lancamentoCriado];
  });

  const idGrupo = '120363000000000000@g.us';
  assert.equal(await economia.modoAtivo(idGrupo), false);

  const resultado = await economia.arrecadar(
    idGrupo,
    2500,
    'Taxa de abertura de empresa (Tico CLT)',
    'Registro da empresa: Café do Tico',
    'teste-taxa-abertura',
    { usuarioId: '5511999999999@s.whatsapp.net' },
  );

  assert.equal(resultado.arrecadado, 2500);
  assert.equal(resultado.duplicado, false);
  assert.deepEqual(atualizacoes[0].update.$inc, {
    'tesouro.bolsaFamilia': 1000,
    'tesouro.licencaParental': 500,
    'tesouro.eventos': 375,
    'tesouro.desenvolvimento': 250,
    'tesouro.reserva': 375,
    'tesouro.arrecadadoTotal': 2500,
  });
  assert.equal(atualizacoes.length, 1);
  assert.equal(lancamentoCriado.requestId, 'teste-taxa-abertura');
  assert.equal(lancamentoCriado.usuarioId, '5511999999999@s.whatsapp.net');
  assert.equal(lancamentoCriado.valor, 2500);
  assert.equal(tentouActivarPolitica, false);
  assert.equal(await economia.modoAtivo(idGrupo), false);
});

test('arrecadação com destino específico credita 100% no Fundo Bolsa Tico e é idempotente', async t => {
  const session = {};
  const atualizacoes = [];
  let lancamentoExistente = null;
  let consultouModoRepublica = false;

  t.mock.method(RepublicaLancamento, 'findOne', () => ({
    session: () => ({ lean: async () => lancamentoExistente }),
  }));
  t.mock.method(RepublicaLancamento, 'create', async (documentos, opcoes) => {
    assert.equal(opcoes.session, session);
    lancamentoExistente = documentos[0];
    return [lancamentoExistente];
  });
  t.mock.method(RepublicaEstado, 'updateOne', async (...args) => {
    atualizacoes.push(args);
    return { acknowledged: true };
  });
  t.mock.method(GrupoConfig, 'findOne', () => {
    consultouModoRepublica = true;
    throw new Error('A contribuição do CLT não deve depender do Modo República.');
  });

  const idGrupo = '120363000000000000@g.us';
  const opcoes = {
    usuarioId: '5511999999999@s.whatsapp.net',
    responsavelId: '5521888888888@s.whatsapp.net',
    observacao: 'Retenção de 5% da folha.',
    session,
  };
  const primeira = await economia.arrecadar(
    idGrupo,
    35,
    'Contribuição salarial Tico CLT',
    'Folha salarial: Tico Serviços',
    'clt-bolsa-tico:contrato-1:turno:4',
    { ...opcoes, fundoDestino: 'bolsa_familia' },
  );
  const segunda = await economia.arrecadar(
    idGrupo,
    35,
    'Contribuição salarial Tico CLT',
    'Folha salarial: Tico Serviços',
    'clt-bolsa-tico:contrato-1:turno:4',
    { ...opcoes, fundoDestino: 'bolsa_familia' },
  );

  assert.equal(primeira.arrecadado, 35);
  assert.equal(primeira.duplicado, false);
  assert.equal(segunda.arrecadado, 0);
  assert.equal(segunda.duplicado, true);
  assert.equal(atualizacoes.length, 1);
  assert.equal(atualizacoes[0][0].idGrupo, idGrupo);
  assert.deepEqual(atualizacoes[0][1].$inc, {
    'tesouro.bolsaFamilia': 35,
    'tesouro.licencaParental': 0,
    'tesouro.eventos': 0,
    'tesouro.desenvolvimento': 0,
    'tesouro.reserva': 0,
    'tesouro.arrecadadoTotal': 35,
  });
  assert.equal(atualizacoes[0][2].session, session);
  assert.equal(lancamentoExistente.fundo, 'bolsa_familia');
  assert.equal(lancamentoExistente.categoria, 'Contribuição salarial Tico CLT');
  assert.equal(lancamentoExistente.tipo, 'arrecadacao');
  assert.equal(lancamentoExistente.valor, 35);
  assert.equal(lancamentoExistente.requestId, 'clt-bolsa-tico:contrato-1:turno:4');
  assert.equal(lancamentoExistente.usuarioId, opcoes.usuarioId);
  assert.equal(lancamentoExistente.responsavelId, opcoes.responsavelId);
  assert.equal(consultouModoRepublica, false);
});

test('IRPF-Tico progressivo calcula apenas as faixas acima da isenção', () => {
  assert.equal(calcularIrpfProgressivo(0), 0);
  assert.equal(calcularIrpfProgressivo(2000), 0);
  assert.equal(calcularIrpfProgressivo(8000), 120);
  assert.equal(calcularIrpfProgressivo(20000), 720);
  assert.equal(calcularIrpfProgressivo(20000, -2), 360);
  assert.equal(calcularIrpfProgressivo(20000, 2), 1080);
});


test('liquidações fiscais aceitam um requestId estável fornecido pela operação de origem', () => {
  assert.equal(
    criarRequestIdImposto('fazenda-colheita:plantio-123'),
    'irpf:fazenda-colheita:plantio-123'
  );
  assert.match(criarRequestIdImposto(), /^irpf:[a-f0-9-]{36}$/u);
});
