'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  GRUPO,
  PN_A,
  LID_A,
  PN_B,
  PN_C,
  PN_D,
  PN_E,
  AGORA,
  criarService,
  criarFilhoRepository,
} = require('./adocao.fixtures');

function mensagem(jid) {
  return { key: { participant: jid } };
}

async function criarPedidoFicticio(fixture, overrides = {}) {
  return fixture.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    nome: 'Luna',
    ...overrides,
  });
}

async function criarPedidoPessoa(fixture, overrides = {}) {
  return fixture.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    pessoaAdotada: { id: PN_C, nome: 'Caio' },
    ...overrides,
  });
}

test('o solicitante pode cancelar enquanto aguarda o consentimento da pessoa marcada', async () => {
  const fixture = criarService();
  await criarPedidoPessoa(fixture);
  await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  const resultado = await fixture.service.cancelarOuRecusar({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    acao: 'cancelar',
  });

  assert.equal(resultado.status, 'cancelada');
  assert.equal(fixture.adocaoRepository.pedidos[0].aguardandoAdotado, false);
  assert.equal(fixture.filhoRepository.filhos.length, 0);
});

test('o responsável convidado pode recusar um pedido pendente', async () => {
  const fixture = criarService();
  await criarPedidoFicticio(fixture);

  const resultado = await fixture.service.cancelarOuRecusar({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    acao: 'recusar',
  });

  assert.equal(resultado.status, 'recusada');
  assert.equal(fixture.adocaoRepository.pedidos[0].status, 'recusada');
  assert.equal(fixture.filhoRepository.filhos.length, 0);
});

test('o parceiro não pode cancelar o pedido iniciado pelo outro responsável', async () => {
  const fixture = criarService();
  await criarPedidoFicticio(fixture);

  const resultado = await fixture.service.cancelarOuRecusar({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    acao: 'cancelar',
  });

  assert.equal(resultado.status, 'acao_nao_autorizada');
  assert.equal(fixture.adocaoRepository.pedidos[0].status, 'pendente');
});

test('pedido expirado não pode ser aprovado', async () => {
  let agora = new Date(AGORA);
  const fixture = criarService({ now: () => agora });
  await criarPedidoFicticio(fixture);
  agora = new Date(AGORA.getTime() + 16 * 60 * 1000);

  const resultado = await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  assert.equal(resultado.status, 'pedido_expirado');
  assert.equal(fixture.adocaoRepository.pedidos[0].status, 'expirada');
  assert.equal(fixture.filhoRepository.filhos.length, 0);
});

test('o limite de três filhos cancela a solicitação sem criar documento', async () => {
  const filhos = criarFilhoRepository({ totalInicial: 3 });
  const fixture = criarService({ filhoRepository: filhos });
  await criarPedidoFicticio(fixture);

  const resultado = await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  assert.equal(resultado.status, 'cancelada');
  assert.equal(resultado.motivo, 'limite_atingido');
  assert.equal(fixture.adocaoRepository.pedidos[0].status, 'cancelada');
  assert.equal(filhos.filhos.length, 0);
});

test('a adoção real é cancelada se a pessoa entrar noutra família antes da conclusão', async () => {
  const fixture = criarService();
  await criarPedidoPessoa(fixture);

  fixture.filhoRepository.filhos.push({
    _id: 'familia-anterior',
    idGrupo: GRUPO,
    jidA: PN_D,
    jidB: PN_A,
    adotado: true,
    adotadoUsuarioId: PN_C,
  });

  const resultado = await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  assert.equal(resultado.status, 'cancelada');
  assert.equal(resultado.motivo, 'pessoa_ja_adotada');
  assert.equal(fixture.adocaoRepository.pedidos[0].status, 'cancelada');
});

test('uma criança já criada para o pedido é recuperada e o pedido passa a aceite', async () => {
  const fixture = criarService();
  const criado = await criarPedidoFicticio(fixture);
  const pedido = criado.pedido;
  pedido.status = 'processando';
  pedido.processamentoEm = new Date(AGORA.getTime() - 3 * 60 * 1000);

  const filho = await fixture.filhoRepository.criar({
    _id: 'filho-reconciliado',
    idGrupo: GRUPO,
    jidA: PN_A,
    jidB: PN_B,
    nome: pedido.nome,
    sexo: pedido.sexo,
    personalidade: pedido.personalidade,
    adotado: true,
    adocaoSolicitacaoId: pedido._id,
  });

  const resultado = await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  assert.equal(resultado.status, 'adocao_concluida');
  assert.equal(resultado.recuperada, true);
  assert.equal(resultado.filho._id, filho._id);
  assert.equal(fixture.filhoRepository.filhos.length, 1);
  assert.equal(pedido.status, 'aceita');
});

test('a licença parental ocorre após a adoção e uma falha secundária não desfaz a família', async () => {
  const ordem = [];
  const fixture = criarService({
    random: () => 0.1,
    modoRepublicaAtivo: async () => {
      ordem.push('modo');
      return true;
    },
    registrarLicencasAdocao: async (grupo, responsaveis, filho) => {
      ordem.push('licenca');
      assert.equal(grupo, GRUPO);
      assert.deepEqual(responsaveis, [PN_A, PN_B]);
      assert.equal(filho.adotado, true);
      throw new Error('Fundo parental indisponível');
    },
  });
  const criado = await criarPedidoFicticio(fixture);

  const resultado = await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  assert.equal(resultado.status, 'adocao_concluida');
  assert.equal(resultado.pedido.status, 'aceita');
  assert.equal(resultado.erroEfeitoSecundario.code, 'LICENCA_PARENTAL_FALHOU');
  assert.equal(fixture.filhoRepository.filhos.length, 1);
  assert.equal(criado.pedido.status, 'aceita');
  assert.deepEqual(ordem, ['modo', 'licenca']);
});

test('falha ao criar o filho restaura o pedido para uma nova tentativa do parceiro', async () => {
  const fixture = criarService();
  await criarPedidoFicticio(fixture);
  fixture.filhoRepository.criar = async () => {
    throw new Error('Mongo indisponível');
  };

  await assert.rejects(
    fixture.service.aprovarResponsavel({
      idGrupo: GRUPO,
      msg: mensagem(PN_B),
      relacionamentos: new Map(),
      grupoContext: fixture.grupoContext,
    }),
    /Mongo indisponível/u
  );

  assert.equal(fixture.adocaoRepository.pedidos[0].status, 'pendente');
  assert.equal(fixture.adocaoRepository.pedidos[0].processamentoEm, null);
});

test('falha de criação após consentimento individual restaura o estado de espera da pessoa', async () => {
  const fixture = criarService();
  await criarPedidoPessoa(fixture);
  await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });
  fixture.filhoRepository.criar = async () => {
    throw new Error('Mongo indisponível');
  };

  await assert.rejects(
    fixture.service.responderAdotado({
      idGrupo: GRUPO,
      msg: mensagem(PN_C),
      grupoContext: fixture.grupoContext,
      acao: 'aceitar',
    }),
    /Mongo indisponível/u
  );

  assert.equal(fixture.adocaoRepository.pedidos[0].status, 'processando');
  assert.equal(fixture.adocaoRepository.pedidos[0].aguardandoAdotado, true);
  assert.equal(fixture.adocaoRepository.pedidos[0].processamentoEm, null);
});


test('adoção funciona com a República desligada e não activa a política de licença parental', async () => {
  let tentouCriarLicenca = false;
  const fixture = criarService({
    random: () => 0.1,
    modoRepublicaAtivo: async () => false,
    registrarLicencasAdocao: async () => {
      tentouCriarLicenca = true;
      throw new Error('A licença política não deveria ser chamada.');
    },
  });
  await criarPedidoFicticio(fixture);

  const resultado = await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  assert.equal(resultado.status, 'adocao_concluida');
  assert.equal(resultado.pedido.status, 'aceita');
  assert.equal(fixture.filhoRepository.filhos.length, 1);
  assert.equal(resultado.erroEfeitoSecundario, null);
  assert.equal(tentouCriarLicenca, false);
});
