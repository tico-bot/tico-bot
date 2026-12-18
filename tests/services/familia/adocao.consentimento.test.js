'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  GRUPO,
  PN_A,
  PN_B,
  PN_C,
  PN_D,
  PN_E,
  AGORA,
  criarService,
  criarGrupoContext,
} = require('./adocao.fixtures');

function mensagem(jid) {
  return { key: { participant: jid } };
}

async function criarPedidoPessoa(fixture) {
  return fixture.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    pessoaAdotada: { id: PN_C, nome: 'Caio' },
  });
}

test('a aprovação do parceiro numa adoção real inicia o consentimento individual', async () => {
  const fixture = criarService();
  const criado = await criarPedidoPessoa(fixture);

  const resultado = await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  assert.equal(resultado.status, 'aguardando_adotado');
  assert.equal(resultado.pedido.status, 'processando');
  assert.equal(resultado.pedido.aguardandoAdotado, true);
  assert.equal(resultado.pedido._id, criado.pedido._id);
  assert.equal(fixture.filhoRepository.filhos.length, 0);
});

test('a pessoa marcada conclui a adoção somente depois do seu consentimento', async () => {
  const fixture = criarService();
  const criado = await criarPedidoPessoa(fixture);
  await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  const resultado = await fixture.service.responderAdotado({
    idGrupo: GRUPO,
    msg: mensagem(PN_C),
    grupoContext: fixture.grupoContext,
    acao: 'aceitar',
  });

  assert.equal(resultado.status, 'adocao_concluida');
  assert.equal(resultado.pedido.status, 'aceita');
  assert.equal(resultado.filho.adotadoUsuarioId, PN_C);
  assert.equal(resultado.filho.adocaoSolicitacaoId, criado.pedido._id);
  assert.equal(fixture.filhoRepository.filhos.length, 1);
});

test('somente a pessoa marcada pode recusar a adoção', async () => {
  const fixture = criarService();
  await criarPedidoPessoa(fixture);
  await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  const terceiro = await fixture.service.responderAdotado({
    idGrupo: GRUPO,
    msg: mensagem(PN_D),
    grupoContext: fixture.grupoContext,
    acao: 'aceitar',
  });
  assert.equal(terceiro.status, 'nenhum_pedido_pendente');

  const pessoa = await fixture.service.responderAdotado({
    idGrupo: GRUPO,
    msg: mensagem(PN_C),
    grupoContext: fixture.grupoContext,
    acao: 'recusar',
  });
  assert.equal(pessoa.status, 'recusada');
  assert.equal(fixture.adocaoRepository.pedidos[0].status, 'recusada');
  assert.equal(fixture.filhoRepository.filhos.length, 0);
});

test('a pessoa marcada escolhe por número quando tem vários pedidos activos', async () => {
  const fixture = criarService();
  const primeiro = await criarPedidoPessoa(fixture);
  const outroCasalService = criarService({
    familiaService: {
      identidade: fixture.identidade,
      async resolverCasalAtual() {
        return {
          identidadesParticipante: [PN_D],
          casalAtual: {
            jidA: PN_D,
            jidB: PN_E,
            identidadesA: [PN_D],
            identidadesB: [PN_E],
            tipo: 'casamento',
          },
        };
      },
    },
    identidade: fixture.identidade,
    adocaoRepository: fixture.adocaoRepository,
    filhoRepository: fixture.filhoRepository,
    capacidadeService: fixture.capacidadeService,
    participantes: [PN_A, PN_B, PN_C, PN_D, PN_E],
  });
  const outroPedido = await outroCasalService.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_D),
    relacionamentos: new Map(),
    grupoContext: outroCasalService.grupoContext,
    pessoaAdotada: { id: PN_C, nome: 'Caio' },
  });
  assert.equal(outroPedido.status, 'pedido_criado');

  for (const pedido of [primeiro.pedido, outroPedido.pedido]) {
    await fixture.adocaoRepository.atualizarEstadoCondicional({
      idGrupo: GRUPO,
      pedidoId: pedido._id,
      estadoEsperado: 'pendente',
      estadoNovo: 'processando',
      campos: { aguardandoAdotado: true },
    });
  }

  const semEscolha = await fixture.service.responderAdotado({
    idGrupo: GRUPO,
    msg: mensagem(PN_C),
    grupoContext: fixture.grupoContext,
    acao: 'aceitar',
  });
  assert.equal(semEscolha.status, 'selecao_necessaria');
  assert.equal(semEscolha.pedidos.length, 2);

  const escolha = await fixture.service.responderAdotado({
    idGrupo: GRUPO,
    msg: mensagem(PN_C),
    grupoContext: outroCasalService.grupoContext,
    acao: 'recusar',
    opcao: '2',
  });
  assert.equal(escolha.status, 'recusada');
  assert.equal(outroPedido.pedido.status, 'recusada');
});

test('o solicitante pode cancelar enquanto aguarda o consentimento da pessoa', async () => {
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

test('uma criança já criada para o pedido é recuperada e o pedido passa a aceite', async () => {
  const fixture = criarService();
  const criado = await fixture.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    nome: 'Luna',
  });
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

test('licença parental ocorre após a adoção e falha secundária não desfaz a família', async () => {
  const ordem = [];
  const fixture = criarService({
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
  const criado = await fixture.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    nome: 'Luna',
  });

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

test('falha ao criar o filho restaura o pedido para nova tentativa do parceiro', async () => {
  const fixture = criarService();
  await fixture.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    nome: 'Luna',
  });
  fixture.filhoRepository.criar = async () => { throw new Error('Mongo indisponível'); };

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
  fixture.filhoRepository.criar = async () => { throw new Error('Mongo indisponível'); };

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

test('um consentimento expirado enquanto aguardava a pessoa marcada passa a estado expirada', async () => {
  let agora = new Date(AGORA);
  const fixture = criarService({ now: () => agora });
  await criarPedidoPessoa(fixture);
  await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  agora = new Date(AGORA.getTime() + 16 * 60 * 1000);
  const resultado = await fixture.service.responderAdotado({
    idGrupo: GRUPO,
    msg: mensagem(PN_C),
    grupoContext: fixture.grupoContext,
    acao: 'aceitar',
  });

  assert.equal(resultado.status, 'pedido_expirado');
  assert.equal(fixture.adocaoRepository.pedidos[0].status, 'expirada');
  assert.equal(fixture.adocaoRepository.pedidos[0].aguardandoAdotado, false);
  assert.equal(fixture.filhoRepository.filhos.length, 0);
});

test('a saída de um responsável cancela o consentimento individual pendente', async () => {
  const fixture = criarService();
  await criarPedidoPessoa(fixture);
  await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  const contextoAposSaida = criarGrupoContext(fixture.identidade, [PN_C]);
  const resultado = await fixture.service.responderAdotado({
    idGrupo: GRUPO,
    msg: mensagem(PN_C),
    grupoContext: contextoAposSaida,
    acao: 'aceitar',
  });

  assert.equal(resultado.status, 'cancelada');
  assert.equal(resultado.motivo, 'responsavel_fora_grupo');
  assert.equal(fixture.adocaoRepository.pedidos[0].status, 'cancelada');
  assert.equal(fixture.adocaoRepository.pedidos[0].aguardandoAdotado, false);
  assert.equal(fixture.filhoRepository.filhos.length, 0);
});
