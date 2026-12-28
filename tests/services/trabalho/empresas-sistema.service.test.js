'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');

const repository = require('../../../src/repositories/trabalho');
const contratos = require('../../../src/services/trabalho/contratos.service');
const service = require('../../../src/services/trabalho/empresas-sistema.service');
const { CONFIG_TICO_CLT, EMPRESAS_SISTEMA } = require('../../../src/config/trabalho');

const grupo = '120363000000000000@g.us';
const candidato = '5511999999999@s.whatsapp.net';

test('mantém cinco empresas oficiais e vinte vagas com códigos únicos', () => {
  assert.equal(EMPRESAS_SISTEMA.length, 5);
  assert.equal(EMPRESAS_SISTEMA.reduce((total, empresa) => total + empresa.vagas.length, 0), 20);

  const codigos = EMPRESAS_SISTEMA.flatMap(empresa => empresa.vagas.map(vaga => vaga.codigo));
  assert.equal(new Set(codigos).size, 20);
  assert.ok(codigos.every(codigo => /^[A-Z]{3}-[A-Z]{3}$/.test(codigo)));
  assert.ok(EMPRESAS_SISTEMA.every(empresa => empresa.nome && empresa.descricao));
});

test('cria as cinco empresas do sistema de forma idempotente por grupo', async t => {
  const registros = new Map();
  const criadas = [];
  t.mock.method(repository, 'buscarEmpresaSistema', async (idGrupo, codigo) => {
    return registros.get(idGrupo + ':' + codigo) || null;
  });
  t.mock.method(repository, 'criarEmpresa', async dados => {
    const criada = { ...dados, _id: 'empresa-' + dados.codigoSistema };
    registros.set(dados.idGrupo + ':' + dados.codigoSistema, criada);
    criadas.push(criada);
    return criada;
  });

  const primeira = await service.garantirEmpresasSistema(grupo);
  const segunda = await service.garantirEmpresasSistema(grupo);

  assert.equal(primeira.length, 5);
  assert.equal(segunda.length, 5);
  assert.equal(criadas.length, 5);
  assert.ok(primeira.every(empresa => empresa.origem === 'sistema'));
  assert.ok(primeira.every(empresa => empresa.saldo === 0 && empresa.folhaReservada === 0));
  assert.ok(primeira.every(empresa => empresa.ownerJid.endsWith('@system.tico')));
});

test('candidatura usa o empregador interno e o salário definido no catálogo', async t => {
  const empresa = {
    _id: 'empresa-atacadao',
    idGrupo: grupo,
    nome: 'Atacadão',
    origem: 'sistema',
    codigoSistema: 'atacadao',
    status: 'ativa',
    ownerJid: 'tico-clt-atacadao@system.tico',
    ownerAliases: ['tico-clt-atacadao@system.tico'],
  };
  let dadosProposta;
  t.mock.method(repository, 'buscarEmpresaSistema', async () => empresa);
  t.mock.method(repository, 'criarEmpresa', async () => {
    throw new Error('A empresa já existe e não deve ser recriada.');
  });
  t.mock.method(contratos, 'enviarProposta', async dados => {
    dadosProposta = dados;
    return { codigo: 'a1b2c3d4', cargo: dados.cargo, salarioPorTurno: dados.salarioPorTurno };
  });

  const resultado = await service.candidatar({
    idGrupo: grupo,
    candidatoJid: candidato,
    candidatoAliases: [candidato],
    codigoVaga: 'ATC-REP',
  });

  assert.equal(resultado.empresa.nome, 'Atacadão');
  assert.equal(resultado.vaga.cargo, 'Repositor');
  assert.equal(resultado.vaga.salarioPorTurno, 600);
  assert.equal(dadosProposta.empregadorJid, empresa.ownerJid);
  assert.deepEqual(dadosProposta.empregadorAliases, empresa.ownerAliases);
  assert.equal(dadosProposta.candidatoJid, candidato);
  assert.equal(dadosProposta.salarioPorTurno, 600);
  assert.equal(dadosProposta.processoAutomatico, true);
  assert.equal(dadosProposta.tempoSelecaoMs, CONFIG_TICO_CLT.selecaoAutomatica.duracaoMs);
  assert.equal(dadosProposta.chanceAprovacao, 90);
});

test('salários maiores reduzem progressivamente a chance de aprovação', () => {
  const chanceRepositor = service.calcularChanceAprovacao(600);
  const chanceVendedor = service.calcularChanceAprovacao(1500);
  const chanceGerente = service.calcularChanceAprovacao(10000);

  assert.equal(chanceRepositor, 90);
  assert.ok(chanceRepositor > chanceVendedor);
  assert.ok(chanceVendedor > chanceGerente);
  assert.equal(chanceGerente, 10);
});

test('processa a candidatura aprovada após o prazo e cria um contrato automático', async t => {
  const candidatura = {
    _id: 'candidatura-1',
    idGrupo: grupo,
    codigo: 'hav-ger-01',
    empresaId: 'empresa-havan',
    empresaNome: 'Havan',
    candidatoJid: candidato,
    candidatoAliases: [candidato],
    cargo: 'Gerente',
    salarioPorTurno: 10000,
    chanceAprovacao: 10,
    processarEm: new Date('2026-12-18T15:02:00.000Z'),
  };
  const agora = new Date('2026-12-18T15:02:00.000Z');
  let parametrosAceite;
  let mensagemEnviada;
  t.mock.method(repository, 'listarCandidaturasSistemaLegadas', async () => []);
  t.mock.method(repository, 'listarCandidaturasAutomaticasVencidas', async data => {
    assert.equal(data.getTime(), agora.getTime());
    return [candidatura];
  });
  t.mock.method(contratos, 'aceitarProposta', async dados => {
    parametrosAceite = dados;
    return { contrato: { _id: 'contrato-1' } };
  });
  const sock = {
    async sendMessage(jid, payload) {
      mensagemEnviada = { jid, payload };
      return { key: { id: 'RESULTADO-1' } };
    },
  };

  const resumo = await service.processarCandidaturasAutomaticas(sock, {
    agora,
    sortear: () => 0.05,
  });

  assert.deepEqual(resumo, {
    examinadas: 1,
    aprovadas: 1,
    recusadas: 0,
    canceladas: 0,
    falhas: 0,
  });
  assert.equal(parametrosAceite.codigo, candidatura.codigo);
  assert.equal(parametrosAceite.automatico, true);
  assert.equal(mensagemEnviada.jid, grupo);
  assert.match(juntarContinuacoesVisuais(mensagemEnviada.payload.text), /CANDIDATURA APROVADA/u);
  assert.match(juntarContinuacoesVisuais(mensagemEnviada.payload.text), /10\.000 Pratas\/turno/u);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagemEnviada.payload.text), /Responda a esta mensagem|48 horas|\/vaga sim/u);
  assert.deepEqual(mensagemEnviada.payload.mentions, [candidato]);
});

test('processa a candidatura recusada sem criar proposta para aceite manual', async t => {
  const candidatura = {
    _id: 'candidatura-2',
    idGrupo: grupo,
    codigo: 'hav-ger-02',
    candidatoJid: candidato,
    empresaNome: 'Havan',
    cargo: 'Gerente',
    salarioPorTurno: 10000,
    chanceAprovacao: 10,
  };
  let statusAtualizado;
  let mensagemEnviada;
  t.mock.method(repository, 'listarCandidaturasSistemaLegadas', async () => []);
  t.mock.method(repository, 'listarCandidaturasAutomaticasVencidas', async () => [candidatura]);
  t.mock.method(repository, 'atualizarStatusProposta', async (...args) => {
    statusAtualizado = args;
    return { _id: args[1], status: args[3].status };
  });
  const sock = {
    async sendMessage(jid, payload) {
      mensagemEnviada = payload;
      return { key: { id: 'RESULTADO-2' } };
    },
  };

  const resumo = await service.processarCandidaturasAutomaticas(sock, {
    agora: new Date('2026-12-18T15:02:00.000Z'),
    sortear: () => 0.95,
  });

  assert.equal(resumo.recusadas, 1);
  assert.equal(statusAtualizado[2], 'em_analise');
  assert.equal(statusAtualizado[3].status, 'recusada');
  assert.match(juntarContinuacoesVisuais(mensagemEnviada.text), /não foi aprovada|nao foi aprovada/iu);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagemEnviada.text), /Responda a esta mensagem|48 horas|\/vaga sim/u);
});

test('migra candidaturas antigas do sistema para análise automática de dois minutos', async t => {
  const agora = new Date('2026-12-18T15:01:00.000Z');
  const candidaturaLegada = {
    _id: 'candidatura-legada',
    idGrupo: grupo,
    codigo: 'hav-ger-legada',
    salarioPorTurno: 10000,
    createdAt: new Date('2026-12-18T15:00:00.000Z'),
  };
  let atualizacao;
  t.mock.method(repository, 'listarCandidaturasSistemaLegadas', async () => [candidaturaLegada]);
  t.mock.method(repository, 'atualizarStatusProposta', async (...args) => {
    atualizacao = args;
    return { _id: args[1], ...args[3] };
  });
  t.mock.method(repository, 'listarCandidaturasAutomaticasVencidas', async () => []);

  await service.processarCandidaturasAutomaticas({
    async sendMessage() {
      throw new Error('A candidatura ainda não completou dois minutos.');
    },
  }, { agora });

  assert.equal(atualizacao[2], 'pendente');
  assert.equal(atualizacao[3].tipoProcesso, 'automatico');
  assert.equal(atualizacao[3].status, 'em_analise');
  assert.equal(atualizacao[3].chanceAprovacao, 10);
  assert.equal(
    atualizacao[3].processarEm.getTime(),
    new Date('2026-12-18T15:02:00.000Z').getTime(),
  );
});

test('recusa códigos de vaga inexistentes sem criar propostas', async t => {
  const criar = t.mock.method(repository, 'criarEmpresa', async () => {
    throw new Error('Não deve criar empresa para código inválido.');
  });

  await assert.rejects(
    () => service.candidatar({
      idGrupo: grupo,
      candidatoJid: candidato,
      candidatoAliases: [candidato],
      codigoVaga: 'XXX-999',
    }),
    { code: 'VAGA_SISTEMA_NAO_ENCONTRADA' },
  );
  assert.equal(criar.mock.callCount(), 0);
});
