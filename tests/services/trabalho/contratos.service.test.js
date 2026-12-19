'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const repository = require('../../../src/repositories/trabalho');
const contratos = require('../../../src/services/trabalho/contratos.service');
const encerramento = require('../../../src/services/trabalho/encerramento.service');

test('salários de propostas precisam ser inteiros positivos dentro do limite', () => {
  assert.equal(contratos.validarSalario(150), 150);
  assert.equal(contratos.validarSalario(10_000_000), 10_000_000);
  assert.throws(() => contratos.validarSalario(0), { code: 'SALARIO_INVALIDO' });
  assert.throws(() => contratos.validarSalario(-10), { code: 'SALARIO_INVALIDO' });
  assert.throws(() => contratos.validarSalario(1.5), { code: 'SALARIO_INVALIDO' });
  assert.throws(() => contratos.validarSalario(10_000_001), { code: 'SALARIO_INVALIDO' });
});

test('a propriedade de empresa é validada por interseção de aliases PN/LID', () => {
  assert.equal(contratos.aliasesIntersect(
    ['5511999999999@s.whatsapp.net', '123456789012345@lid'],
    ['123456789012345@lid'],
  ), true);
  assert.equal(contratos.aliasesIntersect(
    ['5511999999999@s.whatsapp.net'],
    ['5521888888888@s.whatsapp.net'],
  ), false);
  assert.equal(contratos.aliasesIntersect([], ['5521888888888@s.whatsapp.net']), false);
});


test('pedido de demissão encerra o contrato e libera a reserva salarial ativa', async t => {
  const contrato = {
    _id: 'contrato-123',
    empresaId: 'empresa-123',
    empresaNome: 'Tico Serviços',
    cargo: 'Atendente',
    salarioPorTurno: 150,
    turnosConcluidos: 30,
    reservaSalarioAtiva: true,
  };
  const session = {
    withTransaction: async callback => callback(),
    endSession: async () => {},
  };
  const chamadas = { encerramento: [], liberacao: [], beneficios: [] };

  t.mock.method(repository, 'buscarContratoAtivoDoFuncionario', async () => contrato);
  t.mock.method(repository, 'atualizarContratoAtivo', async (...args) => {
    chamadas.encerramento.push(args);
    return { ...contrato, ...args[2] };
  });
  t.mock.method(repository, 'liberarFolhaEmpresa', async (...args) => {
    chamadas.liberacao.push(args);
    return { folhaReservada: 0 };
  });
  t.mock.method(repository, 'encerrarBeneficiosDoContrato', async (...args) => {
    chamadas.beneficios.push(args);
    return { modifiedCount: 1 };
  });
  t.mock.method(mongoose, 'startSession', async () => session);

  const resultado = await encerramento.pedirDemissao({
    idGrupo: '120363000000000000@g.us',
    funcionarioAliases: ['5511999999999@s.whatsapp.net'],
    agora: new Date('2026-12-18T16:00:00.000Z'),
  });

  assert.equal(resultado.status, 'pedido_demissao');
  assert.equal(chamadas.encerramento.length, 1);
  assert.equal(chamadas.liberacao.length, 1);
  assert.equal(chamadas.liberacao[0][2], 150);
  assert.equal(chamadas.liberacao[0][3].session, session);
  assert.equal(chamadas.beneficios.length, 1);
  assert.equal(chamadas.beneficios[0][1], contrato._id);
  assert.equal(chamadas.beneficios[0][2], 30);
  assert.equal(chamadas.beneficios[0][3].session, session);
});

test('encerrar contrato sem reserva ativa não reduz a folha da empresa', async t => {
  const contrato = {
    _id: 'contrato-456',
    empresaId: 'empresa-123',
    empresaNome: 'Tico Serviços',
    cargo: 'Atendente',
    salarioPorTurno: 150,
    turnosConcluidos: 10,
    reservaSalarioAtiva: false,
  };
  const session = {
    withTransaction: async callback => callback(),
    endSession: async () => {},
  };
  t.mock.method(repository, 'buscarContratoAtivoDoFuncionario', async () => contrato);
  t.mock.method(repository, 'atualizarContratoAtivo', async (...args) => ({
    ...contrato,
    ...args[2],
  }));
  const liberacao = t.mock.method(repository, 'liberarFolhaEmpresa', async () => ({
    folhaReservada: 0,
  }));
  const beneficios = t.mock.method(repository, 'encerrarBeneficiosDoContrato', async () => ({ modifiedCount: 2 }));
  t.mock.method(mongoose, 'startSession', async () => session);

  await encerramento.pedirDemissao({
    idGrupo: '120363000000000000@g.us',
    funcionarioAliases: ['5511999999999@s.whatsapp.net'],
  });

  assert.equal(liberacao.mock.callCount(), 0);
  assert.equal(beneficios.mock.callCount(), 1);
});


test('fallback sem transações libera a reserva antes de encerrar o contrato', async t => {
  const contrato = {
    _id: 'contrato-fallback-1',
    empresaId: 'empresa-123',
    salarioPorTurno: 150,
    turnosConcluidos: 45,
    reservaSalarioAtiva: true,
  };
  const ordem = [];

  t.mock.method(mongoose, 'startSession', async () => {
    throw new Error('transactions are not supported on this deployment');
  });
  t.mock.method(repository, 'buscarContratoAtivoDoFuncionario', async () => contrato);
  t.mock.method(repository, 'liberarFolhaEmpresa', async () => {
    ordem.push('liberar');
    return { folhaReservada: 0 };
  });
  t.mock.method(repository, 'atualizarContratoAtivo', async () => {
    ordem.push('encerrar');
    return { ...contrato, status: 'pedido_demissao' };
  });
  t.mock.method(repository, 'encerrarBeneficiosDoContrato', async () => {
    ordem.push('beneficios');
    return { modifiedCount: 1 };
  });

  const resultado = await encerramento.pedirDemissao({
    idGrupo: '120363000000000000@g.us',
    funcionarioAliases: ['5511999999999@s.whatsapp.net'],
  });

  assert.equal(resultado.status, 'pedido_demissao');
  assert.deepEqual(ordem, ['liberar', 'encerrar', 'beneficios']);
});

test('fallback restaura a reserva quando o encerramento do contrato falha', async t => {
  const contrato = {
    _id: 'contrato-fallback-2',
    empresaId: 'empresa-123',
    salarioPorTurno: 150,
    reservaSalarioAtiva: true,
  };
  const ordem = [];

  t.mock.method(mongoose, 'startSession', async () => {
    throw new Error('transactions are not supported on this deployment');
  });
  t.mock.method(repository, 'buscarContratoAtivoDoFuncionario', async () => contrato);
  t.mock.method(repository, 'liberarFolhaEmpresa', async () => {
    ordem.push('liberar');
    return { folhaReservada: 0 };
  });
  t.mock.method(repository, 'atualizarContratoAtivo', async () => {
    ordem.push('encerrar');
    return null;
  });
  const fecharBeneficios = t.mock.method(repository, 'encerrarBeneficiosDoContrato', async () => {
    ordem.push('beneficios');
    return { modifiedCount: 1 };
  });
  t.mock.method(repository, 'reservarFolhaEmpresa', async () => {
    ordem.push('restaurar');
    return { folhaReservada: 150 };
  });

  await assert.rejects(
    () => encerramento.pedirDemissao({
      idGrupo: '120363000000000000@g.us',
      funcionarioAliases: ['5511999999999@s.whatsapp.net'],
    }),
    { code: 'CONTRATO_INDISPONIVEL' },
  );

  assert.deepEqual(ordem, ['liberar', 'encerrar', 'restaurar']);
  assert.equal(fecharBeneficios.mock.callCount(), 0);
});
