'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  GRUPO,
  PN_A,
  PN_B,
  PN_C,
  PN_D,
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

async function criarPedidoPessoa(fixture) {
  return fixture.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    pessoaAdotada: { id: PN_C, nome: 'Caio' },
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
  assert.equal(resultado.pedido.expiresAt.getTime() - AGORA.getTime(), 15 * 60 * 1000);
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

test('a criação de adoção real exige pessoa do grupo que não seja responsável', async () => {
  const fixture = criarService();

  const responsavel = await fixture.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
    pessoaAdotada: { id: '123456789012345@lid', nome: 'Pessoa' },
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

test('a adoção real conserva identidade da pessoa marcada e espera o consentimento', async () => {
  const fixture = criarService();
  const resultado = await criarPedidoPessoa(fixture);

  assert.equal(resultado.status, 'pedido_criado');
  assert.equal(resultado.pedido.sexo, 'pessoa');
  assert.equal(resultado.pedido.nome, 'Caio');
  assert.equal(resultado.pedido.personalidade, 'integrante da família');
  assert.equal(resultado.pedido.adotadoUsuarioId, PN_C);
  assert.equal(resultado.pedido.aguardandoAdotado, false);
});

test('recusa pedido quando um responsável não está na metadata actual do grupo', async () => {
  const fixture = criarService({ participantes: [PN_A] });
  const resultado = await criarPedidoFicticio(fixture);

  assert.equal(resultado.status, 'responsaveis_fora_grupo');
  assert.equal(fixture.adocaoRepository.pedidos.length, 0);
});

test('somente o responsável convidado pode aprovar o pedido', async () => {
  const fixture = criarService();
  await criarPedidoFicticio(fixture);

  const resultado = await fixture.service.aprovarResponsavel({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: fixture.grupoContext,
  });

  assert.equal(resultado.status, 'somente_convidado_pode_aceitar');
  assert.equal(fixture.filhoRepository.filhos.length, 0);
});

test('a aprovação do parceiro conclui a adoção fictícia de forma idempotente', async () => {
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
  assert.deepEqual([
    resultado.filho.felicidade,
    resultado.filho.fome,
    resultado.filho.sono,
    resultado.filho.alegria,
  ], [100, 100, 100, 100]);
  assert.equal(fixture.filhoRepository.filhos.length, 1);
  assert.equal(fixture.adocaoRepository.pedidos[0].status, 'aceita');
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

test('a mesma família não recebe pedidos duplicados quando o relacionamento alterna entre PN e LID', async () => {
  const fixture = criarService();
  const primeiro = await criarPedidoFicticio(fixture);
  assert.equal(primeiro.status, 'pedido_criado');

  const aliasService = criarService({
    identidade: fixture.identidade,
    adocaoRepository: fixture.adocaoRepository,
    filhoRepository: fixture.filhoRepository,
    capacidadeService: fixture.capacidadeService,
    participantes: [PN_A, PN_B, PN_C],
    familiaService: {
      identidade: fixture.identidade,
      async resolverCasalAtual() {
        return {
          identidadesParticipante: [PN_A, '123456789012345@lid'],
          casalAtual: {
            jidA: '123456789012345@lid',
            jidB: PN_B,
            identidadesA: ['123456789012345@lid', PN_A],
            identidadesB: [PN_B],
            tipo: 'casamento',
          },
        };
      },
    },
  });

  const segundo = await aliasService.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: aliasService.grupoContext,
    nome: 'Theo',
  });

  assert.equal(segundo.status, 'pedido_existente');
  assert.equal(segundo.pedido._id, primeiro.pedido._id);
  assert.equal(fixture.adocaoRepository.pedidos.length, 1);
  assert.equal(segundo.pedido.chaveCasal, primeiro.pedido.chaveCasal);
});
