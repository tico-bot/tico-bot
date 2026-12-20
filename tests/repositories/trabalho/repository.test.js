'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Empresa = require('../../../src/models/trabalho/Empresa');
const ContratoTrabalho = require('../../../src/models/trabalho/ContratoTrabalho');
const LancamentoEmpresa = require('../../../src/models/trabalho/LancamentoEmpresa');
const BeneficioTrabalho = require('../../../src/models/trabalho/BeneficioTrabalho');
const PropostaEmprego = require('../../../src/models/trabalho/PropostaEmprego');
const repository = require('../../../src/repositories/trabalho');

test('propostas recebidas excluem empresas do sistema, mesmo em registros legados', async t => {
  let filtro;
  const consulta = {
    sort() { return this; },
    limit() { return this; },
    lean: async () => [],
  };
  t.mock.method(PropostaEmprego, 'find', dados => {
    filtro = dados;
    return consulta;
  });

  await repository.listarPropostasPendentes(
    'grupo@g.us',
    ['5511999999999@s.whatsapp.net'],
  );

  assert.equal(filtro.empregadorJid.$not.test('tico-clt-havan@system.tico'), true);
  assert.equal(filtro.empregadorJid.$not.test('5511888888888@s.whatsapp.net'), false);
  assert.deepEqual(filtro.$or, [
    { tipoProcesso: 'manual' },
    { tipoProcesso: { $exists: false } },
  ]);
});

test('consulta de candidaturas legadas reconhece o domínio interno do Tico', async t => {
  let filtro;
  const consulta = {
    sort() { return this; },
    limit() { return this; },
    lean: async () => [],
  };
  t.mock.method(PropostaEmprego, 'find', dados => {
    filtro = dados;
    return consulta;
  });

  await repository.listarCandidaturasSistemaLegadas();

  assert.equal(filtro.empregadorJid.test('tico-clt-havan@system.tico'), true);
  assert.equal(filtro.empregadorJid.test('5511888888888@s.whatsapp.net'), false);
});

test('reserva de folha só aumenta quando há saldo livre suficiente', async t => {
  let chamada;
  t.mock.method(Empresa, 'findOneAndUpdate', async (...args) => {
    chamada = args;
    return { _id: 'empresa', folhaReservada: 150 };
  });

  const resultado = await repository.reservarFolhaEmpresa(
    '120363000000000000@g.us',
    'empresa-1',
    150,
  );

  assert.equal(resultado.folhaReservada, 150);
  assert.equal(chamada[0].$expr.$gte[1], 150);
  assert.deepEqual(chamada[1], { $inc: { folhaReservada: 150 } });
});

test('retiradas usam somente saldo livre, enquanto pagamentos consomem a reserva', async t => {
  const chamadas = [];
  t.mock.method(Empresa, 'findOneAndUpdate', async (...args) => {
    chamadas.push(args);
    return { _id: 'empresa', saldo: 400, folhaReservada: 20 };
  });

  await repository.retirarSaldoLivreEmpresa('grupo@g.us', 'empresa-1', 50);
  await repository.pagarFolhaEmpresa('grupo@g.us', 'empresa-1', 80, 100);

  assert.equal(chamadas.length, 2);
  assert.deepEqual(chamadas[0][0].$expr.$gte[0], {
    $subtract: ['$saldo', { $ifNull: ['$folhaReservada', 0] }],
  });
  assert.deepEqual(chamadas[1][0].$expr.$and, [
    { $gte: ['$saldo', 80] },
    { $gte: [{ $ifNull: ['$folhaReservada', 0] }, 100] },
  ]);
  assert.equal(chamadas[0][1].$inc.saldo, -50);
  assert.deepEqual(chamadas[1][1].$inc, {
    saldo: -80,
    folhaReservada: -100,
  });
});


test('a cada 15 turnos acumula um dia de férias, sem acumular nos demais', async t => {
  const chamadas = [];
  t.mock.method(ContratoTrabalho, 'findOneAndUpdate', async (...args) => {
    chamadas.push(args);
    return { _id: 'contrato' };
  });

  await repository.registrarTurnoContrato(
    'grupo@g.us', 'contrato', 14,
    { agora: new Date(), atrasoMs: 0, desconto: 0 },
  );
  await repository.registrarTurnoContrato(
    'grupo@g.us', 'contrato', 15,
    { agora: new Date(), atrasoMs: 0, desconto: 0 },
  );
  await repository.registrarTurnoContrato(
    'grupo@g.us', 'contrato', 16,
    { agora: new Date(), atrasoMs: 0, desconto: 0, acumularDecimoTerceiro: true, baseDecimoTerceiro: 700 },
  );

  assert.equal(chamadas[0][1].$inc.feriasDiasDisponiveis, 1);
  assert.equal(chamadas[0][1].$inc.turnosConcluidos, 1);
  assert.equal(chamadas[1][1].$inc.feriasDiasDisponiveis, undefined);
  assert.equal(chamadas[2][1].$inc.feriasDiasDisponiveis, undefined);
  assert.equal(chamadas[2][1].$inc.decimoTerceiroBaseAcumulada, 700);
  assert.equal(chamadas[2][1].$inc.decimoTerceiroTurnosAcumulados, 1);
});

test('o consumo de férias é atómico e exige saldo disponível', async t => {
  let chamada;
  t.mock.method(ContratoTrabalho, 'findOneAndUpdate', async (...args) => {
    chamada = args;
    return { feriasDiasDisponiveis: 1 };
  });

  await repository.consumirDiasFerias('grupo@g.us', 'contrato', 3);
  assert.deepEqual(chamada[0], {
    _id: 'contrato',
    idGrupo: 'grupo@g.us',
    status: 'ativo',
    feriasDiasDisponiveis: { $gte: 3 },
  });
  assert.deepEqual(chamada[1], { $inc: { feriasDiasDisponiveis: -3 } });
});

test('a empresa lista benefícios ativos e valores suspensos à espera de liquidação final', async t => {
  let filtroBeneficios;
  const consulta = {
    sort() { return this; },
    limit() { return this; },
    lean: async () => [],
  };
  t.mock.method(BeneficioTrabalho, 'find', filtro => {
    filtroBeneficios = filtro;
    return consulta;
  });

  await repository.listarBeneficiosDaEmpresa('grupo@g.us', 'empresa-1');

  assert.deepEqual(filtroBeneficios, {
    idGrupo: 'grupo@g.us',
    empresaId: 'empresa-1',
    status: { $in: ['ativo', 'suspenso'] },
  });
});

test('a rescisão suspende benefícios vencidos e encerra os ciclos futuros', async t => {
  const chamadas = [];
  t.mock.method(BeneficioTrabalho, 'updateMany', async (...args) => {
    chamadas.push(args);
    return { modifiedCount: 1 };
  });

  const resultado = await repository.encerrarBeneficiosDoContrato(
    'grupo@g.us', 'contrato-1', 60, { session: { id: 'sessao' } },
  );

  assert.equal(chamadas.length, 2);
  assert.deepEqual(chamadas[0][0], {
    idGrupo: 'grupo@g.us',
    contratoId: 'contrato-1',
    status: 'ativo',
    proximoPagamentoTurno: { $lte: 60 },
  });
  assert.deepEqual(chamadas[0][1], { $set: { status: 'suspenso' } });
  assert.deepEqual(chamadas[1][0].proximoPagamentoTurno, { $gt: 60 });
  assert.deepEqual(resultado, { pendentes: 1, encerrados: 1 });
});

test('última parcela de benefício suspenso encerra a obrigação', async t => {
  let chamada;
  t.mock.method(BeneficioTrabalho, 'findOneAndUpdate', async (...args) => {
    chamada = args;
    return { _id: 'beneficio-1', status: 'encerrado' };
  });

  await repository.registrarPagamentoBeneficio({
    idGrupo: 'grupo@g.us',
    beneficio: {
      _id: 'beneficio-1',
      status: 'suspenso',
      pagamentosRealizados: 2,
      proximoPagamentoTurno: 60,
      intervaloTurnos: 30,
      valor: 100,
    },
    turnoNumero: 60,
  });

  assert.equal(chamada[0].status, 'suspenso');
  assert.equal(chamada[1].$set.status, 'encerrado');
  assert.equal(chamada[1].$set.proximoPagamentoTurno, 90);
  assert.equal(chamada[1].$inc.totalPago, 100);
});

test('o 13.º pendente permanece consultável após desligamento', async t => {
  let filtro;
  const consulta = {
    sort() { return this; },
    limit() { return this; },
    lean: async () => [],
  };
  t.mock.method(ContratoTrabalho, 'find', dados => {
    filtro = dados;
    return consulta;
  });

  await repository.listarContratosDecimoTerceiroPendente('grupo@g.us', 'empresa-1');

  assert.deepEqual(filtro.$or, [
    { status: 'ativo', decimoTerceiroTurnosAcumulados: { $gte: 360 } },
    {
      status: { $in: ['encerrado', 'demitido', 'pedido_demissao'] },
      decimoTerceiroTurnosAcumulados: { $gt: 0 },
    },
  ]);
  assert.deepEqual(filtro.decimoTerceiroBaseAcumulada, { $gt: 0 });
});

test('a folha individual consulta salários e férias remuneradas do funcionário', async t => {
  let filtro;
  const consulta = {
    sort() { return this; },
    limit() { return this; },
    lean: async () => [{ valor: 100, salarioLiquido: 90 }],
  };
  t.mock.method(LancamentoEmpresa, 'find', dados => {
    filtro = dados;
    return consulta;
  });

  const resultado = await repository.listarLancamentosFuncionario(
    'grupo@g.us',
    ['5511999999999@s.whatsapp.net', '123456789012345@lid'],
    10,
  );

  assert.deepEqual(filtro, {
    idGrupo: 'grupo@g.us',
    beneficiarioJid: {
      $in: ['5511999999999@s.whatsapp.net', '123456789012345@lid'],
    },
    tipo: { $in: ['salario', 'ferias', 'decimo_terceiro', 'beneficio'] },
  });
  assert.equal(resultado[0].salarioLiquido, 90);
});
