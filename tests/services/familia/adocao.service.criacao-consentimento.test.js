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

test('cria pedido fictício pendente com prazo de quinze minutos e dados da criança', async () => {
  const fixture = criarService({ random: () => 0.1 });

  const resultado = await criarPedidoFicticio(fixture);

  assert.equal(resultado.status, 'pedido_criado');
  assert.equal(resultado.pedido.status, 'pendente');
  assert.equal(resultado.pedido.solicitanteId, PN_A);
  assert.equal(resultado.pedido.parceiroId, PN_B);
  assert.equal(resultado.pedido.nome, 'Luna');
  assert.equal(resultado.pedido.sexo, 'menino');
  assert.equal(resultado.pedido.personalidade, 'curioso 🔍');
  assert.equal(resultado.pedido.adotadoUsuarioId, undefined);
  assert.equal(
    resultado.pedido.expiresAt.getTime() - AGORA.getTime(),
    15 * 60 * 1000
  );
  assert.equal(fixture.filhoRepository.filhos.length, 0);
});

test('não cria segundo pedido activo para o mesmo casal', async () => {
  const fixture = criarService();

  const [primeiro, segundo] = await Promise.all([
    criarPedidoFicticio(fixture),
    criarPedidoFicticio(fixture, { nome: 'Theo' }),
  ]);

  assert.equal(fixture.adocaoRepository.pedidos.length, 1);
  assert.equal(primeiro.status, 'pedido_criado');
  assert.equal(segundo.status, 'pedido_existente');
  assert.equal(segundo.pedido._id, primeiro.pedido._id);
});

test('a criação de adoção real exige uma pessoa do grupo que não seja responsável', async () => {
  const fixture = criarService();

  const responsavel = await fixture.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    pessoaAdotada: { id: LID_A, nome: 'Pessoa' },
  });
  assert.equal(responsavel.status, 'responsavel_marcado');

  const foraDoGrupo = await fixture.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    pessoaAdotada: { id: PN_D, nome: 'Pessoa externa' },
  });
  assert.equal(foraDoGrupo.status, 'pessoa_fora_grupo');
  assert.equal(fixture.adocaoRepository.pedidos.length, 0);
});

test('a adoção real conserva a identidade da pessoa marcada e aguarda os dois responsáveis', async () => {
  const fixture = criarService();

  const resultado = await criarPedidoPessoa(fixture);

  assert.equal(resultado.status, 'pedido_criado');
  assert.equal(resultado.pedido.sexo, 'pessoa');
  assert.equal(resultado.pedido.nome, 'Caio');
  assert.equal(resultado.pedido.personalidade, 'integrante da família');
  assert.equal(resultado.pedido.adotadoUsuarioId, PN_C);
  assert.equal(resultado.pedido.aguardandoAdotado, false);
});

test('recusa pedido quando um dos responsáveis não está na metadata actual do grupo', async () => {
  const fixture = criarService({ participantes: [PN_A] });

  const resultado = await criarPedidoFicticio(fixture);

  assert.equal(resultado.status, 'responsaveis_fora_grupo');
  assert.equal(fixture.adocaoRepository.pedidos.length, 0);
});

test('somente o responsável convidado pode aprovar o pedido', async () => {
  const fixture = criarService();
  const pedido = await criarPedidoFicticio(fixture);
  assert.equal(pedido.status, 'pedido_criado');

  const solicitante = await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });
  assert.equal(solicitante.status, 'somente_convidado_pode_aceitar');
  assert.equal(fixture.filhoRepository.filhos.length, 0);
});

test('a aprovação do parceiro conclui adoção fictícia de forma idempotente', async () => {
  const fixture = criarService();
  const criado = await criarPedidoFicticio(fixture);

  const resultado = await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  assert.equal(resultado.status, 'adocao_concluida');
  assert.equal(resultado.pedido.status, 'aceita');
  assert.equal(resultado.filho.nome, 'Luna');
  assert.equal(resultado.filho.adotado, true);
  assert.equal(resultado.filho.adocaoSolicitacaoId, criado.pedido._id);
  assert.equal(resultado.filho.jidA, PN_A);
  assert.equal(resultado.filho.jidB, PN_B);
  assert.deepEqual(
    [
      resultado.filho.felicidade,
      resultado.filho.fome,
      resultado.filho.sono,
      resultado.filho.alegria,
    ],
    [100, 100, 100, 100]
  );
  assert.equal(fixture.filhoRepository.filhos.length, 1);
  assert.equal(fixture.adocaoRepository.pedidos[0].status, 'aceita');
});

test('a aprovação do parceiro numa adoção real inicia a fase de consentimento individual', async () => {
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

test('a pessoa marcada conclui a adoção apenas depois do consentimento individual', async () => {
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

test('somente a pessoa marcada pode consentir ou recusar a adoção', async () => {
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
  assert.equal(primeiro.status, 'pedido_criado');

  const segundo = await fixture.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_B),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    pessoaAdotada: { id: PN_C, nome: 'Caio' },
  });
  // O índice parcial impede dois pedidos activos pelo mesmo casal. Cria-se
  // um segundo casal para testar a seleção numérica da pessoa adoptada.
  assert.equal(segundo.status, 'pedido_existente');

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

  // Coloca ambos os pedidos na fase de consentimento da pessoa marcada.
  await fixture.adocaoRepository.atualizarEstadoCondicional({
    idGrupo: GRUPO,
    pedidoId: primeiro.pedido._id,
    estadoEsperado: 'pendente',
    estadoNovo: 'processando',
    campos: { aguardandoAdotado: true },
  });
  await fixture.adocaoRepository.atualizarEstadoCondicional({
    idGrupo: GRUPO,
    pedidoId: outroPedido.pedido._id,
    estadoEsperado: 'pendente',
    estadoNovo: 'processando',
    campos: { aguardandoAdotado: true },
  });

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
