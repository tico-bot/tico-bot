'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const repository = require('../../../src/repositories/trabalho');
const economia = require('../../../src/handlers/republica/economia');
const service = require('../../../src/services/trabalho/decimo-terceiro.service');

const idGrupo = '120363000000000000@g.us';
const empresaId = '507f1f77bcf86cd799439011';
const contrato = {
  _id: '507f1f77bcf86cd799439012',
  empresaId,
  empresaNome: 'Tico Serviços',
  funcionarioJid: '5511999999999@s.whatsapp.net',
  cargo: 'Atendente',
  salarioPorTurno: 100,
  turnosConcluidos: 90,
  decimoTerceiroBaseAcumulada: 36000,
  decimoTerceiroTurnosAcumulados: 90,
  decimoTerceiroCiclosPagos: 0,
};
const empresa = {
  _id: empresaId,
  nome: 'Tico Serviços',
  ownerJid: '5521888888888@s.whatsapp.net',
  status: 'ativa',
};

test('o décimo terceiro fica elegível aos 90 turnos e mantém o cálculo proporcional', () => {
  assert.equal(service.TURNOS_POR_ANO, 90);
  assert.equal(service.obterResumo({
    ...contrato,
    decimoTerceiroTurnosAcumulados: 89,
  }).pronto, false);
  assert.equal(service.obterResumo({
    ...contrato,
    decimoTerceiroTurnosAcumulados: 89,
  }).turnosRestantes, 1);
  assert.equal(service.obterResumo(contrato).pronto, true);
  assert.equal(service.obterValorPendente(contrato), 3000);
  assert.deepEqual(service.obterResumo({
    ...contrato,
    decimoTerceiroTurnosAcumulados: 45,
    decimoTerceiroBaseAcumulada: 18000,
  }), {
    turnosAcumulados: 45,
    turnosRestantes: 45,
    valorEstimado: 1500,
    pronto: false,
    ciclosPagos: 0,
  });
});

test('paga o 13.º após 90 turnos, tributa e zera o acumulado', async t => {
  const chamadas = { reservas: [], pagamentos: [], liquidacoes: [], atualizacoes: [], lancamentos: [] };
  t.mock.method(repository, 'reservarFolhaEmpresa', async (...args) => {
    chamadas.reservas.push(args);
    return { folhaReservada: 3000 };
  });
  t.mock.method(repository, 'pagarFolhaEmpresa', async (...args) => {
    chamadas.pagamentos.push(args);
    return { saldo: 7000 };
  });
  t.mock.method(economia, 'liquidarRenda', async (...args) => {
    chamadas.liquidacoes.push(args);
    return { imposto: 150, liquido: 2850 };
  });
  t.mock.method(repository, 'liquidarAcumuladoDecimoTerceiro', async dados => {
    chamadas.atualizacoes.push(dados);
    return { decimoTerceiroBaseAcumulada: 0, decimoTerceiroTurnosAcumulados: 0 };
  });
  t.mock.method(repository, 'registrarLancamento', async dados => {
    chamadas.lancamentos.push(dados);
    return dados;
  });

  const resultado = await service.processarNoTurno({
    idGrupo,
    empresa,
    contrato,
    funcionarioJid: contrato.funcionarioJid,
    session: { id: 'session' },
  });

  assert.equal(resultado.pago, true);
  assert.equal(resultado.valorBruto, 3000);
  assert.equal(resultado.valorLiquido, 2850);
  assert.equal(chamadas.reservas[0][2], 3000);
  assert.equal(chamadas.pagamentos[0][2], 3000);
  assert.equal(chamadas.liquidacoes[0][2], 3000);
  assert.equal(chamadas.atualizacoes[0].turnosEsperados, 90);
  assert.equal(chamadas.lancamentos[0].tipo, 'decimo_terceiro');
  assert.equal(chamadas.lancamentos[0].requestId, 'decimo-terceiro:' + contrato._id + ':1');
});

test('paga 13.º de empresa do sistema sem caixa ou reserva particular', async t => {
  const empresaSistema = { ...empresa, origem: 'sistema' };
  const reservas = t.mock.method(repository, 'reservarFolhaEmpresa', async () => {
    throw new Error('Empresa do sistema não utiliza reserva particular.');
  });
  const pagamentos = t.mock.method(repository, 'pagarFolhaEmpresa', async () => {
    throw new Error('Empresa do sistema não debita caixa particular.');
  });
  let lancamento;
  t.mock.method(economia, 'liquidarRenda', async (...args) => ({
    imposto: 150,
    liquido: args[2] - 150,
  }));
  t.mock.method(repository, 'liquidarAcumuladoDecimoTerceiro', async () => ({
    decimoTerceiroBaseAcumulada: 0,
  }));
  t.mock.method(repository, 'registrarLancamento', async dados => {
    lancamento = dados;
    return dados;
  });

  const resultado = await service.processarNoTurno({
    idGrupo,
    empresa: empresaSistema,
    contrato,
    funcionarioJid: contrato.funcionarioJid,
    session: { id: 'session' },
  });

  assert.equal(resultado.pago, true);
  assert.equal(resultado.valorBruto, 3000);
  assert.equal(resultado.empresa.saldo, 0);
  assert.equal(lancamento.origemPagamento, 'sistema');
  assert.equal(lancamento.saldoAnterior, 0);
  assert.equal(lancamento.saldoPosterior, 0);
  assert.equal(reservas.mock.callCount(), 0);
  assert.equal(pagamentos.mock.callCount(), 0);
});

test('permite liquidar o 13.º acumulado mesmo após o encerramento do contrato', async t => {
  const encerrado = {
    ...contrato,
    status: 'demitido',
    decimoTerceiroTurnosAcumulados: 180,
    decimoTerceiroBaseAcumulada: 18000,
  };
  const empresaDona = {
    ...empresa,
    ownerAliases: ['5521888888888@s.whatsapp.net'],
  };
  const chamadas = [];
  const session = {
    withTransaction: async callback => callback(),
    endSession: async () => {},
  };
  t.mock.method(repository, 'buscarContratoElegivelDecimoTerceiro', async () => encerrado);
  t.mock.method(repository, 'buscarContratoPorId', async () => encerrado);
  t.mock.method(repository, 'buscarEmpresaPorId', async () => empresaDona);
  t.mock.method(repository, 'reservarFolhaEmpresa', async () => ({ folhaReservada: 3000 }));
  t.mock.method(repository, 'pagarFolhaEmpresa', async () => ({ saldo: 7000 }));
  t.mock.method(economia, 'liquidarRenda', async (...args) => ({
    imposto: Math.floor(args[2] * 0.05),
    liquido: args[2] - Math.floor(args[2] * 0.05),
  }));
  t.mock.method(repository, 'liquidarAcumuladoDecimoTerceiro', async () => ({
    decimoTerceiroBaseAcumulada: 0,
  }));
  t.mock.method(repository, 'registrarLancamento', async dados => {
    chamadas.push(dados);
    return dados;
  });
  t.mock.method(mongoose, 'startSession', async () => session);

  const resultado = await service.pagarParaFuncionario({
    idGrupo,
    empresa: empresaDona,
    empregadorJid: empresaDona.ownerJid,
    empregadorAliases: empresaDona.ownerAliases,
    funcionarioAliases: [encerrado.funcionarioJid],
  });

  assert.equal(resultado.pago, true);
  assert.equal(resultado.valorBruto, 1500);
  assert.equal(resultado.valorLiquido, 1425);
  assert.equal(chamadas[0].tipo, 'decimo_terceiro');
  assert.equal(chamadas[0].beneficiarioJid, encerrado.funcionarioJid);
});

test('mantém o 13.º pendente sem consumir o acumulado quando falta caixa', async t => {
  let pagamento = 0;
  let liquidacao = 0;
  let atualizacao = 0;
  t.mock.method(repository, 'reservarFolhaEmpresa', async () => null);
  t.mock.method(repository, 'pagarFolhaEmpresa', async () => { pagamento += 1; return null; });
  t.mock.method(economia, 'liquidarRenda', async () => { liquidacao += 1; return null; });
  t.mock.method(repository, 'liquidarAcumuladoDecimoTerceiro', async () => { atualizacao += 1; });
  const resultado = await service.processarNoTurno({ idGrupo, empresa, contrato });

  assert.deepEqual(resultado, { pendente: true, valor: 3000 });
  assert.equal(pagamento, 0);
  assert.equal(liquidacao, 0);
  assert.equal(atualizacao, 0);
});
