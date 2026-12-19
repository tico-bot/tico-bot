'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const repository = require('../../../src/repositories/trabalho');
const RepublicaLicenca = require('../../../src/models/RepublicaLicenca');
const economia = require('../../../src/handlers/republica/economia');
const service = require('../../../src/services/trabalho/ferias.service');

const grupo = '120363000000000000@g.us';
const funcionario = '5511999999999@s.whatsapp.net';
const dono = '5521888888888@s.whatsapp.net';
const empresaId = new mongoose.Types.ObjectId();
const contratoId = new mongoose.Types.ObjectId();

function contratoBase() {
  return {
    _id: contratoId,
    idGrupo: grupo,
    empresaId,
    empresaNome: 'Tico Serviços',
    funcionarioJid: funcionario,
    status: 'ativo',
    feriasDiasDisponiveis: 4,
    salarioPorTurno: 800,
    cargo: 'Atendente',
    turnosConcluidos: 30,
  };
}

function queryMock(valor) {
  return {
    session() { return this; },
    lean: async () => valor,
  };
}

test('funcionário solicita férias sem consumir dias antes da aprovação', async t => {
  const contrato = contratoBase();
  const chamadas = [];
  t.mock.method(repository, 'buscarContratoAtivoDoFuncionario', async () => contrato);
  t.mock.method(repository, 'buscarEmpresaPorId', async () => ({ _id: empresaId, origem: 'usuario' }));
  t.mock.method(repository, 'buscarAfastamentoAbertoPorContrato', async () => null);
  t.mock.method(repository, 'criarAfastamento', async dados => {
    chamadas.push(dados);
    return { ...dados, _id: 'pedido-1' };
  });
  t.mock.method(RepublicaLicenca, 'findOne', () => queryMock(null));

  const resultado = await service.solicitar({
    idGrupo: grupo,
    funcionarioJid: funcionario,
    funcionarioAliases: [funcionario],
    dias: 2,
    agora: new Date('2026-12-18T12:00:00Z'),
  });

  assert.equal(resultado.afastamento.status, 'solicitado');
  assert.equal(resultado.afastamento.dias, 2);
  assert.equal(resultado.diasDisponiveis, 4);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].controleAberto, true);
});

test('não permite solicitar mais férias do que o saldo acumulado', async t => {
  const contrato = contratoBase();
  t.mock.method(repository, 'buscarContratoAtivoDoFuncionario', async () => contrato);
  const criar = t.mock.method(repository, 'criarAfastamento', async () => {
    throw new Error('não deveria criar');
  });

  await assert.rejects(
    () => service.solicitar({
      idGrupo: grupo,
      funcionarioJid: funcionario,
      funcionarioAliases: [funcionario],
      dias: 5,
    }),
    { code: 'FERIAS_SALDO_INSUFICIENTE' },
  );
  assert.equal(criar.mock.calls.length, 0);
});

test('empresa do sistema aprova e paga férias automaticamente sem caixa particular', async t => {
  const agora = new Date('2026-12-18T12:00:00Z');
  const contrato = contratoBase();
  const empresaSistema = {
    _id: empresaId,
    nome: 'Atacadão',
    origem: 'sistema',
    ownerJid: 'tico-clt-atacadao@system.tico',
    ownerAliases: ['tico-clt-atacadao@system.tico'],
    status: 'ativa',
  };
  let pedidoCriado;
  let lancamento;
  const reservas = t.mock.method(repository, 'reservarFolhaEmpresa', async () => {
    throw new Error('Empresa do sistema não utiliza reserva particular.');
  });
  const pagamentos = t.mock.method(repository, 'pagarFolhaEmpresa', async () => {
    throw new Error('Empresa do sistema não debita caixa particular.');
  });

  t.mock.method(repository, 'buscarContratoAtivoDoFuncionario', async () => contrato);
  t.mock.method(repository, 'buscarAfastamentoAbertoPorContrato', async () => null);
  t.mock.method(repository, 'criarAfastamento', async dados => {
    pedidoCriado = { ...dados, _id: 'pedido-sistema' };
    return pedidoCriado;
  });
  t.mock.method(repository, 'buscarEmpresaPorId', async () => empresaSistema);
  t.mock.method(repository, 'buscarAfastamentoPorCodigoEmpresa', async () => pedidoCriado);
  t.mock.method(repository, 'buscarContratoPorId', async () => contrato);
  t.mock.method(repository, 'registrarLancamento', async dados => {
    lancamento = dados;
    return dados;
  });
  t.mock.method(repository, 'consumirDiasFerias', async () => ({ feriasDiasDisponiveis: 2 }));
  t.mock.method(repository, 'atualizarAfastamentoSolicitado', async (...args) => ({
    ...pedidoCriado,
    ...args[2],
  }));
  t.mock.method(RepublicaLicenca, 'findOne', () => queryMock(null));
  t.mock.method(economia, 'liquidarRenda', async (...args) => ({
    bruto: args[2],
    imposto: 0,
    liquido: args[2],
  }));
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async callback => callback(),
    endSession: async () => {},
  }));

  const resultado = await service.solicitar({
    idGrupo: grupo,
    funcionarioJid: funcionario,
    funcionarioAliases: [funcionario],
    dias: 2,
    agora,
  });

  assert.equal(resultado.automatico, true);
  assert.equal(resultado.afastamento.status, 'aprovado');
  assert.equal(resultado.afastamento.valorBruto, 1600);
  assert.equal(lancamento.origemPagamento, 'sistema');
  assert.equal(lancamento.saldoAnterior, 0);
  assert.equal(lancamento.saldoPosterior, 0);
  assert.equal(reservas.mock.callCount(), 0);
  assert.equal(pagamentos.mock.callCount(), 0);
});

test('a listagem expira pedidos antigos e mantém apenas os válidos', async t => {
  const agora = new Date('2026-12-18T12:00:00Z');
  const antigo = {
    _id: 'pedido-antigo',
    solicitadoEm: new Date(agora.getTime() - service.SOLICITACAO_VALIDADE_MS - 1),
  };
  const recente = {
    _id: 'pedido-recente',
    solicitadoEm: new Date(agora.getTime() - 60_000),
  };
  const atualizacoes = [];
  t.mock.method(repository, 'listarAfastamentosPendentesEmpresa', async () => [antigo, recente]);
  t.mock.method(repository, 'atualizarAfastamentoSolicitado', async (...args) => {
    atualizacoes.push(args);
    return args[2];
  });

  const resultado = await service.listarPendentesEmpresa(grupo, empresaId, agora);

  assert.deepEqual(resultado, [recente]);
  assert.equal(atualizacoes.length, 1);
  assert.equal(atualizacoes[0][1], 'pedido-antigo');
  assert.equal(atualizacoes[0][2].status, 'expirado');
  assert.equal(atualizacoes[0][2].controleAberto, false);
});

test('aprovação consome saldo e cria período de férias dentro da transação', async t => {
  const agora = new Date('2026-12-18T12:00:00Z');
  const pedido = {
    _id: 'pedido-1',
    codigo: 'a1b2c3d4',
    idGrupo: grupo,
    empresaId,
    contratoId,
    funcionarioJid: funcionario,
    funcionarioAliases: [funcionario],
    dias: 2,
    solicitadoEm: agora,
    status: 'solicitado',
    controleAberto: true,
  };
  const empresa = { _id: empresaId, nome: 'Tico Serviços', ownerAliases: [dono] };
  const chamadas = { consumo: [], atualizacao: [], reservas: [], pagamentos: [], lancamentos: [] };
  t.mock.method(repository, 'buscarAfastamentoPorCodigoEmpresa', async () => pedido);
  t.mock.method(repository, 'buscarContratoPorId', async () => contratoBase());
  t.mock.method(repository, 'buscarEmpresaPorId', async () => ({
    _id: empresaId, nome: 'Tico Serviços', ownerJid: dono, status: 'ativa', saldo: 10000,
  }));
  t.mock.method(repository, 'reservarFolhaEmpresa', async (...args) => {
    chamadas.reservas.push(args);
    return { folhaReservada: 1600 };
  });
  t.mock.method(repository, 'pagarFolhaEmpresa', async (...args) => {
    chamadas.pagamentos.push(args);
    return { saldo: 8400 };
  });
  t.mock.method(repository, 'registrarLancamento', async dados => {
    chamadas.lancamentos.push(dados);
    return dados;
  });
  t.mock.method(economia, 'liquidarRenda', async (...args) => ({
    bruto: args[2], imposto: 80, liquido: args[2] - 80,
  }));
  t.mock.method(repository, 'consumirDiasFerias', async (...args) => {
    chamadas.consumo.push(args);
    return { feriasDiasDisponiveis: 2 };
  });
  t.mock.method(repository, 'atualizarAfastamentoSolicitado', async (...args) => {
    chamadas.atualizacao.push(args);
    return { ...pedido, ...args[2], status: 'aprovado' };
  });
  t.mock.method(RepublicaLicenca, 'findOne', () => queryMock(null));
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async callback => callback(),
    endSession: async () => {},
  }));

  const resultado = await service.decidir({
    idGrupo: grupo,
    empresa,
    empregadorAliases: [dono],
    empregadorJid: dono,
    codigo: 'a1b2c3d4',
    decisao: 'aprovar',
    agora,
  });

  assert.equal(resultado.status, 'aprovado');
  assert.equal(chamadas.consumo.length, 1);
  assert.equal(chamadas.consumo[0][2], 2);
  assert.equal(chamadas.atualizacao[0][2].status, 'aprovado');
  assert.equal(chamadas.reservas[0][2], 1600);
  assert.equal(chamadas.pagamentos[0][2], 1600);
  assert.equal(chamadas.lancamentos[0].tipo, 'ferias');
  assert.equal(chamadas.lancamentos[0].salarioLiquido, 1520);
  assert.equal(new Date(resultado.fim).getTime() - agora.getTime(), 2 * 24 * 60 * 60 * 1000);
});

test('não aprova nem consome férias quando o caixa livre da empresa é insuficiente', async t => {
  const pedido = {
    _id: 'pedido-1',
    codigo: 'a1b2c3d4',
    idGrupo: grupo,
    empresaId,
    contratoId,
    funcionarioJid: funcionario,
    funcionarioAliases: [funcionario],
    dias: 2,
    solicitadoEm: new Date(),
    status: 'solicitado',
    controleAberto: true,
  };
  const empresa = { _id: empresaId, ownerAliases: [dono] };
  let consumo = 0;
  let pagamento = 0;
  let lancamentos = 0;
  t.mock.method(repository, 'buscarAfastamentoPorCodigoEmpresa', async () => pedido);
  t.mock.method(repository, 'buscarContratoPorId', async () => contratoBase());
  t.mock.method(repository, 'buscarEmpresaPorId', async () => ({
    _id: empresaId, nome: 'Tico Serviços', ownerJid: dono, status: 'ativa', saldo: 0,
  }));
  t.mock.method(repository, 'reservarFolhaEmpresa', async () => null);
  t.mock.method(repository, 'pagarFolhaEmpresa', async () => { pagamento += 1; return null; });
  t.mock.method(repository, 'consumirDiasFerias', async () => { consumo += 1; return null; });
  t.mock.method(repository, 'registrarLancamento', async () => { lancamentos += 1; });
  t.mock.method(RepublicaLicenca, 'findOne', () => queryMock(null));
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async callback => callback(),
    endSession: async () => {},
  }));

  await assert.rejects(
    () => service.decidir({
      idGrupo: grupo,
      empresa,
      empregadorAliases: [dono],
      empregadorJid: dono,
      codigo: 'a1b2c3d4',
      decisao: 'aprovar',
    }),
    { code: 'SALDO_EMPRESA_INSUFICIENTE' },
  );

  assert.equal(consumo, 0);
  assert.equal(pagamento, 0);
  assert.equal(lancamentos, 0);
});

test('recusa encerra o pedido sem descontar dias', async t => {
  const pedido = {
    _id: 'pedido-1',
    codigo: 'a1b2c3d4',
    status: 'solicitado',
    controleAberto: true,
    solicitadoEm: new Date(),
  };
  const empresa = { _id: empresaId, ownerAliases: [dono] };
  let atualizacao;
  t.mock.method(repository, 'buscarAfastamentoPorCodigoEmpresa', async () => pedido);
  t.mock.method(repository, 'atualizarAfastamentoSolicitado', async (...args) => {
    atualizacao = args[2];
    return { ...pedido, ...atualizacao };
  });
  const consumo = t.mock.method(repository, 'consumirDiasFerias', async () => null);

  const resultado = await service.decidir({
    idGrupo: grupo,
    empresa,
    empregadorAliases: [dono],
    empregadorJid: dono,
    codigo: 'a1b2c3d4',
    decisao: 'recusar',
  });

  assert.equal(resultado.status, 'recusado');
  assert.equal(atualizacao.controleAberto, false);
  assert.equal(consumo.mock.calls.length, 0);
});
