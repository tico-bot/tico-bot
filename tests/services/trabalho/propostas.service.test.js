'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const repository = require('../../../src/repositories/trabalho');
const identidade = require('../../../src/utils/identity');
const contratos = require('../../../src/services/trabalho/contratos.service');
const { CONFIG_TICO_CLT } = require('../../../src/config/trabalho');

const grupo = '120363000000000000@g.us';
const dono = '5511999999999@s.whatsapp.net';
const candidato = '5521888888888@s.whatsapp.net';
const empresa = {
  _id: 'empresa-123',
  idGrupo: grupo,
  nome: 'Tico Serviços',
  status: 'ativa',
  ownerAliases: [dono, '123456789012345@lid'],
};

test('lista de propostas recebidas nunca devolve candidaturas automáticas', async t => {
  const propostaManual = {
    codigo: 'manual01',
    tipoProcesso: 'manual',
    empregadorJid: dono,
  };
  t.mock.method(repository, 'listarPropostasPendentes', async () => [
    propostaManual,
    {
      codigo: 'autom001',
      tipoProcesso: 'automatico',
      empregadorJid: 'tico-clt-havan@system.tico',
    },
    {
      codigo: 'legada01',
      tipoProcesso: 'manual',
      empregadorJid: 'tico-clt-havan@system.tico',
    },
    {
      codigo: 'legada02',
      empregadorJid: 'tico-clt-atacadao@system.tico',
    },
  ]);

  const resultado = await contratos.listarPropostasRecebidas(grupo, [candidato]);

  assert.deepEqual(resultado, [propostaManual]);
});

test('envia proposta manual com cargo, salário e validade de 15 minutos', async t => {
  let criada;
  t.mock.method(identidade, 'sameWhatsAppIdentity', async () => false);
  t.mock.method(repository, 'buscarContratoAtivoDoFuncionario', async () => null);
  t.mock.method(repository, 'obterReservaFolhaEmpresa', async () => 0);
  t.mock.method(repository, 'listarPropostasPendentes', async () => []);
  t.mock.method(repository, 'criarProposta', async dados => {
    criada = dados;
    return dados;
  });

  const agora = new Date('2026-12-18T15:00:00.000Z');
  const resultado = await contratos.enviarProposta({
    idGrupo: grupo,
    empresa,
    empregadorJid: dono,
    empregadorAliases: [dono],
    candidatoJid: candidato,
    candidatoAliases: [candidato],
    cargo: '  Atendente   de Loja ',
    salarioPorTurno: 150,
    mensagem: 'Horário flexível',
    agora,
  });

  assert.match(resultado.codigo, /^[a-f0-9]{8}$/);
  assert.equal(criada.empresaId, empresa._id);
  assert.equal(criada.empresaNome, empresa.nome);
  assert.equal(criada.cargo, 'Atendente de Loja');
  assert.equal(criada.salarioPorTurno, 150);
  assert.equal(criada.status, 'pendente');
  assert.equal(CONFIG_TICO_CLT.proposta.validadeMs, 15 * 60 * 1000);
  assert.equal(criada.expiraEm.getTime(), agora.getTime() + 15 * 60 * 1000);
});

test('empresa do sistema pode enviar proposta sem caixa particular', async t => {
  let criada;
  const reserva = t.mock.method(repository, 'obterReservaFolhaEmpresa', async () => {
    throw new Error('Empresa do sistema não deve consultar caixa particular.');
  });
  t.mock.method(identidade, 'sameWhatsAppIdentity', async () => false);
  t.mock.method(repository, 'buscarContratoAtivoDoFuncionario', async () => null);
  t.mock.method(repository, 'listarPropostasPendentes', async () => []);
  t.mock.method(repository, 'buscarCandidaturaAutomaticaPendente', async () => null);
  t.mock.method(repository, 'criarProposta', async dados => {
    criada = dados;
    return dados;
  });

  const empresaSistema = {
    ...empresa,
    origem: 'sistema',
    ownerJid: 'tico-clt-atacadao@system.tico',
    ownerAliases: ['tico-clt-atacadao@system.tico'],
  };
  const resultado = await contratos.enviarProposta({
    idGrupo: grupo,
    empresa: empresaSistema,
    empregadorJid: empresaSistema.ownerJid,
    empregadorAliases: empresaSistema.ownerAliases,
    candidatoJid: candidato,
    candidatoAliases: [candidato],
    cargo: 'Repositor',
    salarioPorTurno: 600,
    processoAutomatico: true,
    tempoSelecaoMs: 2 * 60 * 1000,
    chanceAprovacao: 90,
    agora: new Date('2026-12-18T15:00:00.000Z'),
  });

  assert.equal(resultado.status, 'em_analise');
  assert.equal(criada.empresaNome, 'Tico Serviços');
  assert.equal(criada.salarioPorTurno, 600);
  assert.equal(criada.tipoProcesso, 'automatico');
  assert.equal(criada.chanceAprovacao, 90);
  assert.equal(criada.processarEm.getTime(), new Date('2026-12-18T15:02:00.000Z').getTime());
  assert.equal(criada.expiraEm.getTime(), criada.processarEm.getTime());
  assert.equal(reserva.mock.callCount(), 0);
});

test('impede aceitar manualmente candidatura antiga de empresa do sistema', async t => {
  const candidaturaLegada = {
    idGrupo: grupo,
    codigo: 'legada001',
    empregadorJid: 'tico-clt-havan@system.tico',
    candidatoAliases: [candidato],
    status: 'pendente',
    expiraEm: new Date(Date.now() + 60 * 60 * 1000),
  };
  t.mock.method(repository, 'buscarPropostaPorCodigo', async () => candidaturaLegada);

  await assert.rejects(
    () => contratos.aceitarProposta({
      idGrupo: grupo,
      codigo: candidaturaLegada.codigo,
      candidatoJid: candidato,
      candidatoAliases: [candidato],
    }),
    { code: 'PROCESSO_SELETIVO_AUTOMATICO' },
  );
});

test('impede recusar manualmente candidatura antiga de empresa do sistema', async t => {
  const candidaturaLegada = {
    idGrupo: grupo,
    codigo: 'legada002',
    empregadorJid: 'tico-clt-havan@system.tico',
    candidatoAliases: [candidato],
    status: 'pendente',
    expiraEm: new Date(Date.now() + 60 * 60 * 1000),
  };
  t.mock.method(repository, 'buscarPropostaPorCodigo', async () => candidaturaLegada);

  await assert.rejects(
    () => contratos.recusarProposta({
      idGrupo: grupo,
      codigo: candidaturaLegada.codigo,
      candidatoJid: candidato,
      candidatoAliases: [candidato],
    }),
    { code: 'PROCESSO_SELETIVO_AUTOMATICO' },
  );
});

test('somente o proprietário da empresa pode enviar propostas', async t => {
  let consultouIdentidade = false;
  t.mock.method(identidade, 'sameWhatsAppIdentity', async () => {
    consultouIdentidade = true;
    return false;
  });

  await assert.rejects(
    () => contratos.enviarProposta({
      idGrupo: grupo,
      empresa,
      empregadorJid: '5521999999999@s.whatsapp.net',
      candidatoJid: candidato,
      cargo: 'Atendente',
      salarioPorTurno: 100,
    }),
    { code: 'SEM_PERMISSAO_EMPRESA' },
  );
  assert.equal(consultouIdentidade, false);
});

test('não permite enviar proposta para a própria identidade PN/LID', async t => {
  t.mock.method(identidade, 'sameWhatsAppIdentity', async () => true);
  t.mock.method(repository, 'obterReservaFolhaEmpresa', async () => 0);

  await assert.rejects(
    () => contratos.enviarProposta({
      idGrupo: grupo,
      empresa,
      empregadorJid: dono,
      empregadorAliases: [dono],
      candidatoJid: '123456789012345@lid',
      candidatoAliases: ['123456789012345@lid'],
      cargo: 'Atendente',
      salarioPorTurno: 100,
    }),
    { code: 'PROPOSTA_PARA_SI' },
  );
});


test('aceitar proposta de empresa do sistema não cria reserva de caixa privado', async t => {
  const agora = new Date('2026-12-18T15:00:00.000Z');
  const empresaSistema = {
    ...empresa,
    origem: 'sistema',
    ownerJid: 'tico-clt-atacadao@system.tico',
    ownerAliases: ['tico-clt-atacadao@system.tico'],
  };
  const proposta = {
    _id: 'proposta-sistema',
    idGrupo: grupo,
    codigo: 's1s2s3s4',
    empresaId: empresaSistema._id,
    empresaNome: empresaSistema.nome,
    empregadorJid: empresaSistema.ownerJid,
    empregadorAliases: empresaSistema.ownerAliases,
    candidatoJid: candidato,
    candidatoAliases: [candidato],
    cargo: 'Repositor',
    salarioPorTurno: 600,
    tipoProcesso: 'automatico',
    processarEm: new Date(agora.getTime() - 1000),
    status: 'em_analise',
    expiraEm: new Date(agora.getTime() - 1000),
  };
  const session = {
    withTransaction: async callback => callback(),
    endSession: async () => {},
  };
  let dadosContrato;
  let statusEsperado;
  const reserva = t.mock.method(repository, 'reservarFolhaEmpresa', async () => {
    throw new Error('Empresa do sistema não deve reservar caixa particular.');
  });
  t.mock.method(repository, 'buscarPropostaPorCodigo', async () => proposta);
  t.mock.method(repository, 'buscarEmpresaPorId', async () => empresaSistema);
  t.mock.method(repository, 'buscarContratoAtivoDoFuncionario', async () => null);
  t.mock.method(repository, 'criarContrato', async dados => {
    dadosContrato = dados;
    return { ...dados, _id: 'contrato-sistema' };
  });
  t.mock.method(repository, 'atualizarStatusProposta', async (...args) => {
    statusEsperado = args[2];
    return { ...proposta, ...args[3] };
  });
  t.mock.method(mongoose, 'startSession', async () => session);

  const resultado = await contratos.aceitarProposta({
    idGrupo: grupo,
    codigo: proposta.codigo,
    candidatoJid: candidato,
    candidatoAliases: [candidato],
    automatico: true,
    agora,
  });

  assert.equal(resultado.contrato._id, 'contrato-sistema');
  assert.equal(dadosContrato.empresaOrigem, 'sistema');
  assert.equal(dadosContrato.reservaSalarioAtiva, false);
  assert.equal(statusEsperado, 'em_analise');
  assert.equal(reserva.mock.callCount(), 0);
});

test('aceitar proposta cria contrato e reserva a folha na mesma transação', async t => {
  const agora = new Date('2026-12-18T15:00:00.000Z');
  const proposta = {
    _id: 'proposta-123',
    idGrupo: grupo,
    codigo: 'a1b2c3d4',
    empresaId: empresa._id,
    empresaNome: empresa.nome,
    empregadorJid: dono,
    empregadorAliases: [dono],
    candidatoJid: candidato,
    candidatoAliases: [candidato],
    cargo: 'Atendente',
    salarioPorTurno: 150,
    status: 'pendente',
    expiraEm: new Date(agora.getTime() + 60 * 60 * 1000),
  };
  const session = {
    withTransaction: async callback => callback(),
    endSession: async () => {},
  };
  const chamadas = { reservas: [], contratos: [], status: [] };

  t.mock.method(repository, 'buscarPropostaPorCodigo', async () => proposta);
  t.mock.method(repository, 'buscarEmpresaPorId', async () => empresa);
  t.mock.method(repository, 'buscarContratoAtivoDoFuncionario', async () => null);
  t.mock.method(repository, 'reservarFolhaEmpresa', async (...args) => {
    chamadas.reservas.push(args);
    return { ...empresa, folhaReservada: 150 };
  });
  t.mock.method(repository, 'criarContrato', async dados => {
    chamadas.contratos.push(dados);
    return { ...dados, _id: 'contrato-123' };
  });
  t.mock.method(repository, 'atualizarStatusProposta', async (...args) => {
    chamadas.status.push(args);
    return { ...proposta, ...args[3] };
  });
  t.mock.method(mongoose, 'startSession', async () => session);

  const resultado = await contratos.aceitarProposta({
    idGrupo: grupo,
    codigo: proposta.codigo,
    candidatoJid: candidato,
    candidatoAliases: [candidato],
    agora,
  });

  assert.equal(resultado.contrato._id, 'contrato-123');
  assert.equal(resultado.contrato.status, 'ativo');
  assert.equal(resultado.proposta.status, 'aceita');
  assert.equal(chamadas.reservas.length, 1);
  assert.equal(chamadas.reservas[0][2], 150);
  assert.equal(chamadas.reservas[0][3].session, session);
  assert.equal(chamadas.contratos.length, 1);
  assert.equal(chamadas.contratos[0].funcionarioJid, candidato);
  assert.equal(chamadas.status[0][4].session, session);
});
