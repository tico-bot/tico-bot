'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const repository = require('../../../src/repositories/trabalho');
const economia = require('../../../src/handlers/republica/economia');
const service = require('../../../src/services/trabalho/beneficios.service');

const idGrupo = '120363000000000000@g.us';
const empresa = {
  _id: '507f1f77bcf86cd799439011',
  nome: 'Tico Serviços',
  ownerJid: '5521888888888@s.whatsapp.net',
  ownerAliases: ['5521888888888@s.whatsapp.net'],
  status: 'ativa',
};
const contrato = {
  _id: '507f1f77bcf86cd799439012',
  empresaId: empresa._id,
  empresaNome: empresa.nome,
  funcionarioJid: '5511999999999@s.whatsapp.net',
  funcionarioAliases: ['5511999999999@s.whatsapp.net'],
  cargo: 'Atendente',
  turnosConcluidos: 45,
};
const beneficio = {
  _id: 'beneficio-1',
  tipo: 'alimentacao',
  nome: 'Vale-alimentação',
  valor: 100,
  intervaloTurnos: 30,
  proximoPagamentoTurno: 60,
  pagamentosRealizados: 1,
};

test('normaliza categoria e valida limite dos benefícios', () => {
  assert.equal(service.normalizarTipo('alimentação'), 'alimentacao');
  for (const tipo of ['transporte', 'saude', 'moradia', 'personalizado']) {
    assert.throws(() => service.normalizarTipo(tipo), { code: 'BENEFICIO_TIPO_INVALIDO' });
  }
  assert.equal(service.normalizarValor(150), 150);
  assert.throws(() => service.normalizarTipo('armas'), { code: 'BENEFICIO_TIPO_INVALIDO' });
  assert.throws(() => service.normalizarValor(0), { code: 'BENEFICIO_VALOR_INVALIDO' });
});

test('proprietário configura benefício para contrato ativo com primeira data em 30 turnos', async t => {
  let criado;
  t.mock.method(repository, 'buscarContratoAtivoNaEmpresa', async () => contrato);
  t.mock.method(repository, 'buscarBeneficioAtivo', async () => null);
  t.mock.method(repository, 'criarBeneficio', async dados => {
    criado = dados;
    return dados;
  });

  const resultado = await service.configurar({
    idGrupo,
    empresa,
    empregadorJid: empresa.ownerJid,
    empregadorAliases: empresa.ownerAliases,
    funcionarioJid: contrato.funcionarioJid,
    funcionarioAliases: contrato.funcionarioAliases,
    tipo: 'alimentação',
    valor: 150,
  });

  assert.equal(resultado.proximoPagamentoTurno, 75);
  assert.equal(resultado.intervaloTurnos, 30);
  assert.equal(criado.tipo, 'alimentacao');
  assert.equal(criado.valor, 150);
  assert.equal(criado.status, 'ativo');
});

test('benefício vencido paga automaticamente, tributa e agenda o próximo ciclo', async t => {
  const chamadas = { reservas: [], pagamentos: [], economia: [], atualizacoes: [], lancamentos: [] };
  t.mock.method(repository, 'listarBeneficiosVencidosDoContrato', async () => [beneficio]);
  t.mock.method(repository, 'reservarFolhaEmpresa', async (...args) => {
    chamadas.reservas.push(args);
    return { folhaReservada: 100 };
  });
  t.mock.method(repository, 'pagarFolhaEmpresa', async (...args) => {
    chamadas.pagamentos.push(args);
    return { saldo: 4900 };
  });
  t.mock.method(economia, 'liquidarRenda', async (...args) => {
    chamadas.economia.push(args);
    return { imposto: 5, liquido: 95 };
  });
  t.mock.method(repository, 'registrarPagamentoBeneficio', async dados => {
    chamadas.atualizacoes.push(dados);
    return { pagamentosRealizados: 2 };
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
    turnoNumero: 60,
    session: { id: 'session' },
  });

  assert.equal(resultado.pagos.length, 1);
  assert.equal(resultado.pagos[0].valorLiquido, 95);
  assert.equal(chamadas.reservas[0][2], 100);
  assert.equal(chamadas.pagamentos[0][2], 100);
  assert.equal(chamadas.atualizacoes[0].turnoNumero, 60);
  assert.equal(chamadas.lancamentos[0].tipo, 'beneficio');
  assert.equal(chamadas.lancamentos[0].beneficioTipo, 'alimentacao');
});

test('quita todos os ciclos vencidos quando o funcionário retorna após vários períodos', async t => {
  const lancamentos = [];
  t.mock.method(repository, 'listarBeneficiosVencidosDoContrato', async () => [beneficio]);
  t.mock.method(repository, 'reservarFolhaEmpresa', async () => ({ folhaReservada: 100 }));
  t.mock.method(repository, 'pagarFolhaEmpresa', async () => ({ saldo: 4900 }));
  t.mock.method(economia, 'liquidarRenda', async (...args) => ({
    imposto: 5,
    liquido: args[2] - 5,
  }));
  t.mock.method(repository, 'registrarPagamentoBeneficio', async ({ beneficio: atual }) => ({
    ...atual,
    pagamentosRealizados: atual.pagamentosRealizados + 1,
    proximoPagamentoTurno: atual.proximoPagamentoTurno + atual.intervaloTurnos,
  }));
  t.mock.method(repository, 'registrarLancamento', async dados => {
    lancamentos.push(dados);
    return dados;
  });

  const resultado = await service.processarNoTurno({
    idGrupo,
    empresa,
    contrato,
    funcionarioJid: contrato.funcionarioJid,
    turnoNumero: 120,
  });

  assert.equal(resultado.pagos.length, 3);
  assert.equal(lancamentos.length, 3);
  assert.deepEqual(lancamentos.map(item => item.requestId), [
    'beneficio:beneficio-1:2',
    'beneficio:beneficio-1:3',
    'beneficio:beneficio-1:4',
  ]);
});

test('liquida benefícios vencidos e suspensos depois do encerramento do contrato', async t => {
  const contratoEncerrado = { ...contrato, status: 'demitido', turnosConcluidos: 60 };
  const beneficioSuspenso = { ...beneficio, status: 'suspenso' };
  const session = {
    withTransaction: async callback => callback(),
    endSession: async () => {},
  };
  const lancamentos = [];
  t.mock.method(repository, 'buscarContratoEncerradoDaEmpresa', async () => contratoEncerrado);
  t.mock.method(repository, 'buscarContratoPorId', async () => contratoEncerrado);
  t.mock.method(repository, 'buscarEmpresaPorId', async () => empresa);
  t.mock.method(repository, 'listarBeneficiosVencidosDoContrato', async () => [beneficioSuspenso]);
  t.mock.method(repository, 'reservarFolhaEmpresa', async () => ({ folhaReservada: 100 }));
  t.mock.method(repository, 'pagarFolhaEmpresa', async () => ({ saldo: 4900 }));
  t.mock.method(economia, 'liquidarRenda', async (...args) => ({
    imposto: 5,
    liquido: args[2] - 5,
  }));
  t.mock.method(repository, 'registrarPagamentoBeneficio', async () => ({
    ...beneficioSuspenso,
    status: 'encerrado',
    proximoPagamentoTurno: 90,
  }));
  t.mock.method(repository, 'registrarLancamento', async dados => {
    lancamentos.push(dados);
    return dados;
  });
  t.mock.method(mongoose, 'startSession', async () => session);

  const resultado = await service.liquidarPendentesDesligamento({
    idGrupo,
    empresa,
    empregadorJid: empresa.ownerJid,
    empregadorAliases: empresa.ownerAliases,
    funcionarioAliases: contrato.funcionarioAliases,
  });

  assert.equal(resultado.pagos.length, 1);
  assert.equal(resultado.pagos[0].nome, 'Vale-alimentação');
  assert.equal(resultado.pendentes.length, 0);
  assert.equal(lancamentos[0].requestId, 'beneficio:beneficio-1:2');
});

test('preserva benefício suspenso se a empresa ainda não tiver caixa para a liquidação final', async t => {
  const contratoEncerrado = { ...contrato, status: 'demitido', turnosConcluidos: 60 };
  const beneficioSuspenso = { ...beneficio, status: 'suspenso' };
  const session = {
    withTransaction: async callback => callback(),
    endSession: async () => {},
  };
  let pagamentos = 0;
  t.mock.method(repository, 'buscarContratoEncerradoDaEmpresa', async () => contratoEncerrado);
  t.mock.method(repository, 'buscarContratoPorId', async () => contratoEncerrado);
  t.mock.method(repository, 'buscarEmpresaPorId', async () => empresa);
  t.mock.method(repository, 'listarBeneficiosVencidosDoContrato', async () => [beneficioSuspenso]);
  t.mock.method(repository, 'reservarFolhaEmpresa', async () => null);
  t.mock.method(repository, 'pagarFolhaEmpresa', async () => { pagamentos += 1; return null; });
  t.mock.method(economia, 'liquidarRenda', async () => null);
  t.mock.method(mongoose, 'startSession', async () => session);

  const resultado = await service.liquidarPendentesDesligamento({
    idGrupo,
    empresa,
    empregadorJid: empresa.ownerJid,
    empregadorAliases: empresa.ownerAliases,
    funcionarioAliases: contrato.funcionarioAliases,
  });

  assert.equal(resultado.pagos.length, 0);
  assert.equal(resultado.pendentes.length, 1);
  assert.equal(pagamentos, 0);
});

test('mantém benefício vencido pendente quando a empresa não tem caixa livre', async t => {
  let pagamentos = 0;
  let creditos = 0;
  t.mock.method(repository, 'listarBeneficiosVencidosDoContrato', async () => [beneficio]);
  t.mock.method(repository, 'reservarFolhaEmpresa', async () => null);
  t.mock.method(repository, 'pagarFolhaEmpresa', async () => { pagamentos += 1; return null; });
  t.mock.method(economia, 'liquidarRenda', async () => { creditos += 1; return null; });

  const resultado = await service.processarNoTurno({
    idGrupo, empresa, contrato, turnoNumero: 60,
  });

  assert.equal(resultado.pagos.length, 0);
  assert.equal(resultado.pendentes.length, 1);
  assert.equal(pagamentos, 0);
  assert.equal(creditos, 0);
});
