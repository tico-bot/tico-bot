'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const repository = require('../../../src/repositories/trabalho');
const economia = require('../../../src/handlers/republica/economia');
const { criarDataNoFuso } = require('../../../src/utils/config/tempo');
const folha = require('../../../src/services/trabalho/folha.service');
const afastamentoService = require('../../../src/services/trabalho/afastamento.service');
const decimoTerceiroService = require('../../../src/services/trabalho/decimo-terceiro.service');
const beneficiosService = require('../../../src/services/trabalho/beneficios.service');

const minuto = 60_000;
const grupo = '120363000000000000@g.us';
const funcionario = '5511999999999@s.whatsapp.net';

function criarCenario(ultimoTrabalhoMsAtras) {
  const agora = criarDataNoFuso(2026, 12, 18, 10, 0);
  const contrato = {
    _id: new mongoose.Types.ObjectId(),
    idGrupo: grupo,
    empresaId: new mongoose.Types.ObjectId(),
    empresaNome: 'Tico Serviços',
    empregadorJid: '5521888888888@s.whatsapp.net',
    funcionarioJid: funcionario,
    cargo: 'Atendente',
    salarioPorTurno: 800,
    turnosConcluidos: 2,
    ultimoTrabalho: new Date(agora.getTime() - ultimoTrabalhoMsAtras),
  };
  const empresa = {
    _id: contrato.empresaId,
    idGrupo: grupo,
    nome: 'Tico Serviços',
    ownerJid: contrato.empregadorJid,
    status: 'ativa',
    saldo: 1_000,
  };
  const session = {
    withTransaction: async callback => callback(),
    endSession: async () => {},
  };
  return { agora, contrato, empresa, session };
}

function mockarRepositorio(t, cenario, saldoEmpresa = 400, resultadosRemuneracao = {}) {
  const chamadas = {
    bloqueioAfastamento: [],
    debitoEmpresa: [],
    contribuicaoBolsaTico: [],
    liquidacao: [],
    atualizacaoTurno: [],
    lancamento: [],
    justaCausa: [],
    liberacaoReserva: [],
    criacaoReserva: [],
    decimoTerceiro: [],
    beneficios: [],
  };

  t.mock.method(afastamentoService, 'verificarBloqueioJornada', async (...args) => {
    chamadas.bloqueioAfastamento.push(args);
    return { retornoRegularizado: false };
  });
  t.mock.method(repository, 'buscarContratoAtivoDoFuncionario', async () => cenario.contrato);
  t.mock.method(repository, 'buscarEmpresaPorId', async () => cenario.empresa);
  t.mock.method(repository, 'buscarLancamentoPorRequestId', async () => null);
  t.mock.method(repository, 'reservarFolhaEmpresa', async (...args) => {
    chamadas.criacaoReserva.push(args);
    if (saldoEmpresa === null) return null;
    return { ...cenario.empresa, folhaReservada: args[2] };
  });
  t.mock.method(repository, 'pagarFolhaEmpresa', async (...args) => {
    chamadas.debitoEmpresa.push(args);
    if (saldoEmpresa === null) return null;
    return { ...cenario.empresa, saldo: saldoEmpresa, folhaReservada: 0 };
  });
  t.mock.method(repository, 'registrarTurnoContrato', async (...args) => {
    chamadas.atualizacaoTurno.push(args);
    return {
      ...cenario.contrato,
      turnosConcluidos: cenario.contrato.turnosConcluidos + 1,
      ultimoTrabalho: cenario.agora,
      reservaSalarioAtiva: false,
    };
  });
  t.mock.method(repository, 'registrarLancamento', async dados => {
    chamadas.lancamento.push(dados);
    return dados;
  });
  t.mock.method(repository, 'atualizarContratoAtivo', async (...args) => {
    chamadas.justaCausa.push(args);
    return { ...cenario.contrato, ...args[2] };
  });
  t.mock.method(repository, 'liberarFolhaEmpresa', async (...args) => {
    chamadas.liberacaoReserva.push(args);
    return { ...cenario.empresa, folhaReservada: 0 };
  });
  t.mock.method(decimoTerceiroService, 'processarNoTurno', async (...args) => {
    chamadas.decimoTerceiro.push(args);
    return resultadosRemuneracao.decimoTerceiro || null;
  });
  t.mock.method(beneficiosService, 'processarNoTurno', async (...args) => {
    chamadas.beneficios.push(args);
    return resultadosRemuneracao.beneficios || { pagos: [], pendentes: [], empresa: null };
  });
  t.mock.method(economia, 'arrecadar', async (...args) => {
    chamadas.contribuicaoBolsaTico.push(args);
    return { arrecadado: args[1], duplicado: false };
  });
  t.mock.method(economia, 'liquidarRenda', async (...args) => {
    chamadas.liquidacao.push(args);
    const descontoAdicional = Number(args[5]?.descontoAdicional) || 0;
    const liquido = Math.max(0, args[2] - descontoAdicional - 30);
    return {
      bruto: args[2],
      descontoAdicional,
      imposto: 30,
      liquido,
      carteira: { gold: liquido },
    };
  });
  t.mock.method(mongoose, 'startSession', async () => cenario.session);

  return chamadas;
}

test('informa os detalhes do intervalo quando o próximo ponto ainda está bloqueado', async t => {
  const cenario = criarCenario(20 * minuto);
  const chamadas = mockarRepositorio(t, cenario);
  let erroCapturado;

  await assert.rejects(
    () => folha.processarTurno({
      idGrupo: grupo,
      funcionarioJid: funcionario,
      agora: cenario.agora,
    }),
    erro => {
      erroCapturado = erro;
      return erro.code === 'TURNO_EM_ANDAMENTO';
    },
  );

  assert.equal(erroCapturado.detalhes.empresaNome, 'Tico Serviços');
  assert.equal(erroCapturado.detalhes.cargo, 'Atendente');
  assert.equal(erroCapturado.detalhes.turnosConcluidos, 2);
  assert.equal(erroCapturado.detalhes.ultimoTrabalho.getTime(), cenario.contrato.ultimoTrabalho.getTime());
  assert.equal(erroCapturado.detalhes.intervaloTurnosMs, 40 * minuto);
  assert.equal(erroCapturado.detalhes.tempoComercialMs, 20 * minuto);
  assert.equal(erroCapturado.detalhes.tempoRestanteMs, 20 * minuto);
  assert.equal(chamadas.atualizacaoTurno.length, 0);
  assert.equal(chamadas.lancamento.length, 0);
});

test('paga pelo caixa da empresa e registra desconto proporcional no ledger', async t => {
  const cenario = criarCenario(50 * minuto);
  const chamadas = mockarRepositorio(t, cenario);
  const resultado = await folha.processarTurno({
    idGrupo: grupo,
    funcionarioJid: funcionario,
    agora: cenario.agora,
  });

  assert.equal(resultado.salarioBruto, 800);
  assert.equal(resultado.atrasoMs, 10 * minuto);
  assert.equal(resultado.descontoAtraso, 200);
  assert.equal(resultado.salarioBase, 600);
  assert.equal(resultado.contribuicaoBolsaTico, 30);
  assert.equal(resultado.imposto, 30);
  assert.equal(resultado.salarioLiquido, 540);
  assert.equal(resultado.contrato.turnosConcluidos, 3);

  assert.equal(chamadas.bloqueioAfastamento.length, 1);
  assert.equal(chamadas.debitoEmpresa.length, 1);
  assert.equal(chamadas.criacaoReserva.length, 1);
  assert.equal(chamadas.criacaoReserva[0][2], 800);
  assert.equal(chamadas.debitoEmpresa[0][2], 600);
  assert.equal(chamadas.debitoEmpresa[0][3], 800);
  assert.equal(chamadas.debitoEmpresa[0][4].session, cenario.session);
  assert.equal(chamadas.contribuicaoBolsaTico.length, 1);
  assert.equal(chamadas.contribuicaoBolsaTico[0][1], 30);
  assert.match(chamadas.contribuicaoBolsaTico[0][4], /clt-bolsa-tico:.*:turno:3$/);
  assert.equal(chamadas.contribuicaoBolsaTico[0][5].session, cenario.session);
  assert.equal(chamadas.contribuicaoBolsaTico[0][5].fundoDestino, 'bolsa_familia');
  assert.equal(chamadas.liquidacao[0][2], 600);
  assert.equal(chamadas.liquidacao[0][5].session, cenario.session);
  assert.equal(chamadas.liquidacao[0][5].descontoAdicional, 30);
  assert.equal(chamadas.atualizacaoTurno[0][4].session, cenario.session);
  assert.equal(chamadas.lancamento.length, 1);
  assert.equal(chamadas.lancamento[0].salarioBruto, 800);
  assert.equal(chamadas.lancamento[0].descontoAtraso, 200);
  assert.equal(chamadas.lancamento[0].atrasoMs, 10 * minuto);
  assert.equal(chamadas.lancamento[0].empresaNome, 'Tico Serviços');
  assert.equal(chamadas.lancamento[0].cargo, 'Atendente');
  assert.equal(chamadas.lancamento[0].imposto, 30);
  assert.equal(chamadas.lancamento[0].contribuicaoBolsaTico, 30);
  assert.equal(chamadas.lancamento[0].salarioLiquido, 540);
  assert.equal(chamadas.decimoTerceiro.length, 1);
  assert.equal(chamadas.beneficios.length, 1);
});

test('paga salário de empresa do sistema sem debitar ou reservar caixa particular', async t => {
  const cenario = criarCenario(40 * minuto);
  cenario.empresa.origem = 'sistema';
  cenario.contrato.empresaOrigem = 'sistema';
  const chamadas = mockarRepositorio(t, cenario);

  const resultado = await folha.processarTurno({
    idGrupo: grupo,
    funcionarioJid: funcionario,
    agora: cenario.agora,
  });

  assert.equal(resultado.salarioBruto, 800);
  assert.equal(resultado.contribuicaoBolsaTico, 40);
  assert.equal(resultado.salarioLiquido, 730);
  assert.equal(resultado.empresa.saldo, 0);
  assert.equal(chamadas.criacaoReserva.length, 0);
  assert.equal(chamadas.debitoEmpresa.length, 0);
  assert.equal(chamadas.lancamento[0].origemPagamento, 'sistema');
  assert.equal(chamadas.lancamento[0].saldoAnterior, 0);
  assert.equal(chamadas.lancamento[0].saldoPosterior, 0);
});

test('liquida 13.º salário e benefícios após concluir o ciclo de 90 turnos', async t => {
  const cenario = criarCenario(40 * minuto);
  cenario.contrato.turnosConcluidos = 89;
  const decimoTerceiro = {
    pago: true,
    valorBruto: 2400,
    valorLiquido: 2280,
    empresa: { ...cenario.empresa, saldo: 6000 },
  };
  const beneficios = {
    pagos: [{ nome: 'Vale-alimentação', valorLiquido: 95 }],
    pendentes: [],
    empresa: { ...cenario.empresa, saldo: 5900 },
  };
  const chamadas = mockarRepositorio(t, cenario, 400, { decimoTerceiro, beneficios });

  const resultado = await folha.processarTurno({
    idGrupo: grupo,
    funcionarioJid: funcionario,
    agora: cenario.agora,
  });

  assert.equal(resultado.contrato.turnosConcluidos, 90);
  assert.equal(resultado.decimoTerceiro.pago, true);
  assert.equal(resultado.beneficios.pagos.length, 1);
  assert.equal(resultado.empresa.saldo, 5900);
  assert.equal(chamadas.atualizacaoTurno[0][3].acumularDecimoTerceiro, true);
  assert.equal(chamadas.atualizacaoTurno[0][3].baseDecimoTerceiro, 800);
  assert.equal(chamadas.decimoTerceiro[0][0].contrato.turnosConcluidos, 90);
  assert.equal(chamadas.decimoTerceiro[0][0].session, cenario.session);
  assert.equal(chamadas.beneficios[0][0].turnoNumero, 90);
  assert.equal(chamadas.beneficios[0][0].session, cenario.session);
});

test('calcula a contribuição do Bolsa Tico em 5% e arredonda para baixo', () => {
  assert.equal(folha.calcularContribuicaoBolsaTico(600), 30);
  assert.equal(folha.calcularContribuicaoBolsaTico(799), 39);
  assert.equal(folha.calcularContribuicaoBolsaTico(19), 0);
  assert.equal(folha.calcularContribuicaoBolsaTico(-100), 0);
});

test('usa a reserva contratual já existente sem reservar o salário duas vezes', async t => {
  const cenario = criarCenario(40 * minuto);
  cenario.contrato.reservaSalarioAtiva = true;
  const chamadas = mockarRepositorio(t, cenario);

  const resultado = await folha.processarTurno({
    idGrupo: grupo,
    funcionarioJid: funcionario,
    agora: cenario.agora,
  });

  assert.equal(resultado.salarioBase, 800);
  assert.equal(chamadas.criacaoReserva.length, 0);
  assert.equal(chamadas.debitoEmpresa[0][2], 800);
  assert.equal(chamadas.debitoEmpresa[0][3], 800);
  assert.equal(resultado.contrato.reservaSalarioAtiva, false);
});

test('não registra nem credita salário quando o caixa da empresa é insuficiente', async t => {
  const cenario = criarCenario(40 * minuto);
  const chamadas = mockarRepositorio(t, cenario, null);

  await assert.rejects(
    () => folha.processarTurno({
      idGrupo: grupo,
      funcionarioJid: funcionario,
      agora: cenario.agora,
    }),
    { code: 'SALDO_EMPRESA_INSUFICIENTE' },
  );

  assert.equal(chamadas.liquidacao.length, 0);
  assert.equal(chamadas.atualizacaoTurno.length, 0);
  assert.equal(chamadas.lancamento.length, 0);
});

test('a justa causa é confirmada antes do retorno de erro e não gera folha salarial', async t => {
  const cenario = criarCenario(80 * minuto);
  cenario.contrato.reservaSalarioAtiva = true;
  const chamadas = mockarRepositorio(t, cenario);

  let erroJustaCausa;
  await assert.rejects(
    () => folha.processarTurno({
      idGrupo: grupo,
      funcionarioJid: funcionario,
      agora: cenario.agora,
    }),
    erro => {
      erroJustaCausa = erro;
      return erro.code === 'JUSTA_CAUSA_ATRASO';
    },
  );

  assert.equal(erroJustaCausa.detalhes.empresaNome, 'Tico Serviços');
  assert.equal(erroJustaCausa.detalhes.cargo, 'Atendente');
  assert.equal(erroJustaCausa.detalhes.tempoComercialMs, 80 * minuto);
  assert.equal(erroJustaCausa.detalhes.atrasoMs, 40 * minuto);
  assert.equal(erroJustaCausa.detalhes.toleranciaMs, 30 * minuto);
  assert.equal(erroJustaCausa.detalhes.reservaSalarioLiberada, true);
  assert.equal(chamadas.justaCausa.length, 1);
  assert.equal(chamadas.justaCausa[0][2].status, 'demitido');
  assert.equal(chamadas.liberacaoReserva.length, 1);
  assert.equal(chamadas.liberacaoReserva[0][2], cenario.contrato.salarioPorTurno);
  assert.equal(chamadas.liquidacao.length, 0);
  assert.equal(chamadas.lancamento.length, 0);
});
