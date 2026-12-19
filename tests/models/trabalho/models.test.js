'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  Empresa,
  PropostaEmprego,
  ContratoTrabalho,
  LancamentoEmpresa,
} = require('../../../src/models/trabalho');

const grupo = '120363000000000000@g.us';
const dono = '5511999999999@s.whatsapp.net';
const candidato = '5521888888888@s.whatsapp.net';

test('empresa exige grupo, nome normalizado e proprietário', async () => {
  const valida = new Empresa({
    idGrupo: grupo,
    nome: 'Tico Serviços',
    nomeNormalizado: 'tico servicos',
    ownerJid: dono,
    ownerAliases: [dono],
  });
  await valida.validate();
  assert.equal(valida.saldo, 0);
  assert.equal(valida.folhaReservada, 0);
  assert.equal(valida.status, 'ativa');

  const invalida = new Empresa({ nome: 'Sem proprietário' });
  const erro = await invalida.validate().then(() => null, error => error);
  assert.ok(erro.errors.idGrupo);
  assert.ok(erro.errors.nomeNormalizado);
  assert.ok(erro.errors.ownerJid);
});

test('proposta registra salário, destinatário, estado e prazo', async () => {
  const proposta = new PropostaEmprego({
    idGrupo: grupo,
    codigo: 'a1b2c3d4',
    empresaId: new Empresa({
      idGrupo: grupo,
      nome: 'Tico',
      nomeNormalizado: 'tico',
      ownerJid: dono,
    })._id,
    empresaNome: 'Tico',
    empregadorJid: dono,
    candidatoJid: candidato,
    cargo: 'Atendente',
    salarioPorTurno: 150,
    expiraEm: new Date(Date.now() + 60_000),
  });
  await proposta.validate();
  assert.equal(proposta.status, 'pendente');
  assert.deepEqual(proposta.mensagemIds, []);
});

test('contrato exige proposta, empresa, funcionário e salário', async () => {
  const propostaId = new PropostaEmprego()._id;
  const contrato = new ContratoTrabalho({
    idGrupo: grupo,
    empresaId: new Empresa()._id,
    empresaNome: 'Tico',
    propostaId,
    empregadorJid: dono,
    funcionarioJid: candidato,
    cargo: 'Atendente',
    salarioPorTurno: 150,
  });
  await contrato.validate();
  assert.equal(contrato.status, 'ativo');
  assert.equal(contrato.reservaSalarioAtiva, false);
  assert.equal(contrato.turnosConcluidos, 0);
});

test('ledger conserva valor, saldo e detalhamento do desconto', async () => {
  const lancamento = new LancamentoEmpresa({
    idGrupo: grupo,
    empresaId: new Empresa()._id,
    requestId: 'contrato:turno:1',
    tipo: 'salario',
    responsavelJid: dono,
    beneficiarioJid: candidato,
    valor: 120,
    empresaNome: 'Tico Serviços',
    cargo: 'Atendente',
    turnoNumero: 3,
    salarioBruto: 150,
    descontoAtraso: 30,
    atrasoMs: 8 * 60_000,
    imposto: 5,
    contribuicaoBolsaTico: 6,
    salarioLiquido: 109,
    saldoAnterior: 500,
    saldoPosterior: 380,
  });
  await lancamento.validate();
  assert.equal(lancamento.tipo, 'salario');
  assert.equal(lancamento.empresaNome, 'Tico Serviços');
  assert.equal(lancamento.cargo, 'Atendente');
  assert.equal(lancamento.turnoNumero, 3);
  assert.equal(lancamento.imposto, 5);
  assert.equal(lancamento.contribuicaoBolsaTico, 6);
  assert.equal(lancamento.salarioLiquido, 109);
});
