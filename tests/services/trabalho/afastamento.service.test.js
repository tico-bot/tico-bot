'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const repository = require('../../../src/repositories/trabalho');
const RepublicaLicenca = require('../../../src/models/RepublicaLicenca');
const { verificarBloqueioJornada } = require('../../../src/services/trabalho/afastamento.service');

const grupo = '120363000000000000@g.us';
const funcionario = '5511999999999@s.whatsapp.net';
const contrato = {
  _id: 'contrato-1',
  idGrupo: grupo,
  funcionarioJid: funcionario,
};

function queryMock(valor) {
  return { lean: async () => valor };
}

test('bloqueia o ponto enquanto as férias aprovadas estiverem ativas', async t => {
  t.mock.method(repository, 'buscarAfastamentoAprovadoDoContrato', async () => ({
    _id: 'ferias-1',
    fim: new Date(Date.now() + 60_000),
  }));
  const consultaParental = t.mock.method(RepublicaLicenca, 'findOne', () => queryMock(null));

  await assert.rejects(
    () => verificarBloqueioJornada({
      idGrupo: grupo,
      contrato,
      funcionarioAliases: [funcionario],
    }),
    { code: 'FERIAS_EM_ANDAMENTO' },
  );
  assert.equal(consultaParental.mock.calls.length, 0);
});

test('conclui férias expiradas e regulariza o relógio de retorno', async t => {
  const agora = new Date('2026-12-18T15:00:00Z');
  let atualizacaoContrato;
  t.mock.method(repository, 'buscarAfastamentoAprovadoDoContrato', async () => ({
    _id: 'ferias-1',
    fim: new Date(agora.getTime() - 60_000),
  }));
  t.mock.method(repository, 'concluirAfastamentoAprovado', async () => ({ _id: 'ferias-1' }));
  t.mock.method(RepublicaLicenca, 'findOne', () => queryMock(null));
  t.mock.method(RepublicaLicenca, 'find', () => queryMock([]));
  t.mock.method(repository, 'regularizarUltimoTrabalho', async (...args) => {
    atualizacaoContrato = args[2];
    return { modifiedCount: 1 };
  });

  const resultado = await verificarBloqueioJornada({
    idGrupo: grupo,
    contrato: { ...contrato },
    funcionarioAliases: [funcionario],
    agora,
  });

  assert.equal(resultado.retornoRegularizado, true);
  assert.equal(atualizacaoContrato.getTime(), agora.getTime() - 40 * 60_000);
});

test('bloqueia o ponto durante licença parental ativa', async t => {
  t.mock.method(repository, 'buscarAfastamentoAprovadoDoContrato', async () => null);
  t.mock.method(RepublicaLicenca, 'findOne', () => queryMock({
    fim: new Date(Date.now() + 60_000),
  }));

  await assert.rejects(
    () => verificarBloqueioJornada({
      idGrupo: grupo,
      contrato,
      funcionarioAliases: [funcionario],
    }),
    { code: 'LICENCA_PARENTAL_ATIVA' },
  );
});
