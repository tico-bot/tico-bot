'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarSaudeService } = require('../../../src/services/familia').saude;

const GRUPO = '120363000000000101@g.us';
const A = '5511999999991@s.whatsapp.net';
const A_LID = '123456789012345@lid';
const B = '5511999999992@s.whatsapp.net';
const AGORA = new Date('2026-12-18T16:00:00.000Z');
const CUSTO = 300;

function criarIdentidade() {
  const aliases = {
    [A]: [A, A_LID],
    [A_LID]: [A_LID, A],
  };
  const normalizarListaJids = valores => {
    const lista = Array.isArray(valores) ? valores : [valores];
    return [...new Set(lista.filter(value =>
      typeof value === 'string' && /@(s[.]whatsapp[.]net|lid)$/u.test(value)
    ))];
  };

  return {
    normalizarListaJids,
    async resolverIdentidadesRemetente() { return [A, A_LID]; },
    async resolverIdentidadesJid(ids) {
      const principal = normalizarListaJids(ids)[0];
      return normalizarListaJids(aliases[principal] || [principal]);
    },
    identidadesSeSobrepoem(idsA, idsB) {
      const a = new Set(normalizarListaJids(idsA));
      return normalizarListaJids(idsB).some(id => a.has(id));
    },
  };
}

function criarFilho(overrides = {}) {
  return {
    _id: 'filho-1',
    idGrupo: GRUPO,
    jidA: A,
    jidB: B,
    nome: 'Luna',
    sexo: 'menina',
    adotado: false,
    doente: true,
    felicidade: 0,
    fome: 5,
    sono: 20,
    alegria: 10,
    ultimaAtualizacaoAtributos: new Date(AGORA.getTime() - 5 * 60 * 60 * 1000),
    async save(options = {}) {
      this.saves = (this.saves || 0) + 1;
      this.saveOptions = options;
      if (this.erroSave) throw this.erroSave;
      this.doente = false;
      return this;
    },
    ...overrides,
  };
}

function criarSession({
  erroTransacao = null,
  chamadas = [],
} = {}) {
  return {
    async withTransaction(fn) {
      chamadas.push('transacao');
      if (erroTransacao) throw erroTransacao;
      return fn();
    },
    async endSession() {
      chamadas.push('encerrar-sessao');
    },
  };
}

function criarFixture({
  filho = criarFilho(),
  filhos = null,
  erroTransacao = null,
  erroCarteira = null,
  erroEstorno = null,
  saldoCarteira = 120,
  cicloVidaService = null,
} = {}) {
  const lista = filhos || [filho];
  const chamadas = {
    buscarDoente: [],
    buscarId: [],
    carteira: [],
    lifecycle: [],
    capacidade: [],
    sessoes: [],
  };
  const repositorio = {
    async listarPorResponsavel(args) {
      chamadas.buscarDoente.push(args);
      return lista;
    },
    async buscarPorId(args) {
      chamadas.buscarId.push(args);
      return lista.find(item => item._id === args.filhoId) || null;
    },
  };
  const identidade = criarIdentidade();
  const mongoose = {
    async startSession() {
      chamadas.sessoes.push('start');
      return criarSession({
        erroTransacao: typeof erroTransacao === 'function' ? erroTransacao() : erroTransacao,
        chamadas: chamadas.sessoes,
      });
    },
  };
  const alterarGold = async (idUsuario, idGrupo, valor, descricao, opcoes = {}) => {
    chamadas.carteira.push({ idUsuario, idGrupo, valor, descricao, opcoes });
    if (valor < 0 && erroCarteira) throw erroCarteira;
    if (valor > 0 && erroEstorno) throw erroEstorno;
    return { idWhatsApp: idUsuario, idGrupo, gold: valor < 0 ? 900 : 1200 };
  };
  const getCarteira = async (idUsuario, idGrupo) => {
    chamadas.carteira.push({ idUsuario, idGrupo, leitura: true });
    return { idWhatsApp: idUsuario, idGrupo, gold: saldoCarteira };
  };
  const service = criarSaudeService({
    mongoose,
    filhoRepository: repositorio,
    identidade,
    alterarGold,
    getCarteira,
    cicloVidaService: cicloVidaService || {
      async atualizarAtributosFilho(alvo, instante) {
        chamadas.lifecycle.push({ id: alvo._id, instante });
      },
    },
    now: () => new Date(AGORA),
  });

  return { service, filho, filhos: lista, chamadas };
}

function mensagem() {
  return { key: { participant: A } };
}

test('remédio usa transação central, debita 300 Pratas e cura para atributos 60', async () => {
  const fixture = criarFixture();

  const resultado = await fixture.service.comprarRemedio({
    idGrupo: GRUPO,
    msg: mensagem(),
    nomeFilho: 'Luna',
  });

  assert.equal(resultado.status, 'curado');
  assert.equal(resultado.filho.doente, false);
  assert.deepEqual([
    resultado.filho.felicidade,
    resultado.filho.fome,
    resultado.filho.sono,
    resultado.filho.alegria,
  ], [60, 60, 60, 60]);
  assert.equal(resultado.custo, CUSTO);
  assert.equal(resultado.unidadeApresentacao, 'Prata');
  assert.equal(resultado.campoPersistidoCarteira, 'gold');
  assert.equal(resultado.transacaoMongo, true);
  assert.equal(resultado.filho.ultimaAtualizacaoAtributos.getTime(), AGORA.getTime());
  assert.equal(fixture.chamadas.carteira.length, 1);
  assert.equal(fixture.chamadas.carteira[0].valor, -CUSTO);
  assert.equal(fixture.chamadas.carteira[0].idUsuario, A);
  assert.equal(fixture.chamadas.carteira[0].idGrupo, GRUPO);
  assert.ok(fixture.chamadas.carteira[0].opcoes.session);
  assert.equal(fixture.filho.saveOptions.session, fixture.chamadas.carteira[0].opcoes.session);
  assert.equal(fixture.chamadas.lifecycle.length, 1);
});

test('sem filho doente não consulta nem debita a carteira', async () => {
  const filho = criarFilho({ doente: false });
  const fixture = criarFixture({ filho });

  const resultado = await fixture.service.comprarRemedio({
    idGrupo: GRUPO,
    msg: mensagem(),
    nomeFilho: 'Luna',
  });

  assert.equal(resultado.status, 'filho_nao_doente');
  assert.equal(fixture.chamadas.carteira.length, 0);
  assert.equal(fixture.chamadas.sessoes.length, 0);
});

test('saldo insuficiente é informado sem alterar o filho', async () => {
  const filho = criarFilho();
  const fixture = criarFixture({
    filho,
    erroCarteira: new RangeError('saldo insuficiente'),
  });

  const resultado = await fixture.service.comprarRemedio({
    idGrupo: GRUPO,
    msg: mensagem(),
    nomeFilho: 'Luna',
  });

  assert.equal(resultado.status, 'saldo_insuficiente');
  assert.equal(resultado.custo, CUSTO);
  assert.equal(resultado.carteira.gold, 120);
  assert.equal(fixture.chamadas.carteira.at(-1).leitura, true);
  assert.equal(filho.doente, true);
  assert.equal(filho.saveOptions, undefined);
});

test('MongoDB standalone usa débito central e estorno se salvar o filho falhar', async () => {
  const filho = criarFilho({ erroSave: new Error('falha ao salvar Filho') });
  const fixture = criarFixture({
    filho,
    erroTransacao: new Error('Transaction numbers are only allowed on a replica set member or mongos'),
  });

  await assert.rejects(
    fixture.service.comprarRemedio({ idGrupo: GRUPO, msg: mensagem(), nomeFilho: 'Luna' }),
    /falha ao salvar Filho/u
  );

  assert.deepEqual(
    fixture.chamadas.carteira.map(item => item.valor),
    [-CUSTO, CUSTO]
  );
  assert.equal(fixture.chamadas.carteira[0].opcoes.session, undefined);
  assert.equal(fixture.chamadas.carteira[1].descricao, 'Estorno do remédio para filho');
  assert.equal(filho.doente, true);
  assert.equal(filho.ultimaAtualizacaoAtributos.getTime(), AGORA.getTime() - 5 * 60 * 60 * 1000);
});

test('falha ao estornar um remédio gera erro crítico identificável', async () => {
  const fixture = criarFixture({
    filho: criarFilho({ erroSave: new Error('Falha no save') }),
    erroTransacao: new Error('Standalone does not support transactions'),
    erroEstorno: new Error('Carteira indisponível'),
  });

  await assert.rejects(
    fixture.service.comprarRemedio({ idGrupo: GRUPO, msg: mensagem(), nomeFilho: 'Luna' }),
    erro => erro.code === 'MEDICINE_REFUND_FAILED'
  );
});

test('falha não relacionada com suporte transacional não cai para débito sem transação', async () => {
  const fixture = criarFixture({
    erroTransacao: new Error('Mongo network timeout'),
  });

  await assert.rejects(
    fixture.service.comprarRemedio({ idGrupo: GRUPO, msg: mensagem(), nomeFilho: 'Luna' }),
    /Mongo network timeout/u
  );
  assert.equal(fixture.chamadas.carteira.length, 0);
});

test('a trava familiar impede que duas compras curem e cobrem pelo mesmo filho', async () => {
  const filho = criarFilho();
  const fixture = criarFixture({ filho });
  const resultados = await Promise.all([
    fixture.service.comprarRemedio({ idGrupo: GRUPO, msg: mensagem(), nomeFilho: 'Luna' }),
    fixture.service.comprarRemedio({ idGrupo: GRUPO, msg: mensagem(), nomeFilho: 'Luna' }),
  ]);

  assert.equal(resultados.filter(item => item.status === 'curado').length, 1);
  assert.equal(resultados.filter(item => item.status === 'filho_ja_curado').length, 1);
  assert.equal(fixture.chamadas.carteira.length, 1);
  assert.equal(filho.doente, false);
});

test('grupo inválido é rejeitado antes de consultar filho ou carteira', async () => {
  const fixture = criarFixture();

  await assert.rejects(
    fixture.service.comprarRemedio({ idGrupo: A, msg: mensagem() }),
    /idGrupo válido/u
  );

  assert.equal(fixture.chamadas.buscarDoente.length, 0);
  assert.equal(fixture.chamadas.carteira.length, 0);
});

test('falha no save dentro de uma transação replica-set não tenta estorno fora da sessão', async () => {
  const filho = criarFilho({ erroSave: new Error('Erro de validação do Filho') });
  const fixture = criarFixture({ filho });

  await assert.rejects(
    fixture.service.comprarRemedio({ idGrupo: GRUPO, msg: mensagem(), nomeFilho: 'Luna' }),
    /Erro de validação do Filho/u
  );

  assert.equal(fixture.chamadas.carteira.length, 1);
  assert.ok(fixture.chamadas.carteira[0].opcoes.session);
  assert.equal(filho.doente, true);
  assert.equal(filho.felicidade, 0);
  assert.equal(filho.ultimaAtualizacaoAtributos.getTime(), AGORA.getTime() - 5 * 60 * 60 * 1000);
});
