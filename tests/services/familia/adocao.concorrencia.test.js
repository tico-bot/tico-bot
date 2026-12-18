'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  GRUPO,
  PN_A,
  PN_B,
  criarService: criarAdocaoFixture,
} = require('./adocao.fixtures');
const {
  criarUsuarioRepository,
  criarService: criarNascimentoFixture,
} = require('./nascimento.fixtures');

function mensagem(jid) {
  return { key: { participant: jid } };
}

test('nascimento e adoção simultâneos compartilham a trava e não ultrapassam três filhos', async () => {
  const adocao = criarAdocaoFixture({
    filhoRepository: require('./adocao.fixtures').criarFilhoRepository({
      totalInicial: 2,
    }),
  });
  await adocao.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: adocao.grupoContext,
    nome: 'Luna',
  });

  const usuarioRepository = criarUsuarioRepository();
  const nascimento = criarNascimentoFixture({
    familia: adocao.familiaService,
    usuarioRepository,
    filhoRepository: adocao.filhoRepository,
    capacidadeService: adocao.capacidadeService,
    random: () => 0,
  });

  const [resultadoA, resultadoB] = await Promise.all([
    adocao.service.aprovarResponsavel({
      idGrupo: GRUPO,
      msg: mensagem(PN_B),
      relacionamentos: new Map(),
      grupoContext: adocao.grupoContext,
    }),
    nascimento.tentarNascimento({
      idGrupo: GRUPO,
      msg: mensagem(PN_A),
      relacionamentos: new Map(),
    }),
  ]);

  const estados = [resultadoA.status, resultadoB.status];
  const criouAdocao = estados.includes('adocao_concluida');
  const criouNascimento = estados.includes('nascido');
  assert.equal(Number(criouAdocao) + Number(criouNascimento), 1);

  const filhoCriado = adocao.filhoRepository.filhos.length;
  assert.equal(filhoCriado, 1);

  const total = await adocao.filhoRepository.contarPorCasal({
    idGrupo: GRUPO,
    identidadesA: [PN_A],
    identidadesB: [PN_B],
  });
  assert.equal(total, 3);

  if (criouAdocao) {
    assert.equal(resultadoA.status, 'adocao_concluida');
    assert.equal(resultadoB.status, 'limite_atingido');
    assert.equal(adocao.adocaoRepository.pedidos[0].status, 'aceita');
  } else {
    assert.equal(resultadoA.status, 'cancelada');
    assert.equal(resultadoA.motivo, 'limite_atingido');
    assert.equal(resultadoB.status, 'nascido');
    assert.equal(adocao.adocaoRepository.pedidos[0].status, 'cancelada');
  }
});

test('duas famílias concorrentes não conseguem adoptar a mesma pessoa real', async () => {
  const participantes = [PN_A, PN_B, '5511999999993@s.whatsapp.net', '5511999999994@s.whatsapp.net', '5511999999995@s.whatsapp.net'];
  const primeira = criarAdocaoFixture({ participantes });
  const segunda = criarAdocaoFixture({
    identidade: primeira.identidade,
    adocaoRepository: primeira.adocaoRepository,
    filhoRepository: primeira.filhoRepository,
    capacidadeService: primeira.capacidadeService,
    participantes,
    familiaService: {
      identidade: primeira.identidade,
      async resolverCasalAtual({ msg }) {
        return {
          identidadesParticipante: [msg?.key?.participant || '5511999999994@s.whatsapp.net'],
          casalAtual: {
            jidA: '5511999999994@s.whatsapp.net',
            jidB: '5511999999995@s.whatsapp.net',
            identidadesA: ['5511999999994@s.whatsapp.net'],
            identidadesB: ['5511999999995@s.whatsapp.net'],
            tipo: 'casamento',
          },
        };
      },
    },
  });

  const pessoa = '5511999999993@s.whatsapp.net';
  const pedidoA = await primeira.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem(PN_A),
    relacionamentos: new Map(),
    grupoContext: primeira.grupoContext,
    pessoaAdotada: { id: pessoa, nome: 'Caio' },
  });
  const pedidoB = await segunda.service.criarSolicitacao({
    idGrupo: GRUPO,
    msg: mensagem('5511999999994@s.whatsapp.net'),
    relacionamentos: new Map(),
    grupoContext: segunda.grupoContext,
    pessoaAdotada: { id: pessoa, nome: 'Caio' },
  });
  assert.equal(pedidoA.status, 'pedido_criado');
  assert.equal(pedidoB.status, 'pedido_criado');

  await Promise.all([
    primeira.service.aprovarResponsavel({
      idGrupo: GRUPO,
      msg: mensagem(PN_B),
      relacionamentos: new Map(),
      grupoContext: primeira.grupoContext,
    }),
    segunda.service.aprovarResponsavel({
      idGrupo: GRUPO,
      msg: mensagem('5511999999995@s.whatsapp.net'),
      relacionamentos: new Map(),
      grupoContext: segunda.grupoContext,
    }),
  ]);

  const contarOriginal = primeira.filhoRepository.contarPorCasal.bind(primeira.filhoRepository);
  let contagens = 0;
  let abrirContagens;
  const barreira = new Promise(resolve => { abrirContagens = resolve; });
  primeira.filhoRepository.contarPorCasal = async args => {
    const total = await contarOriginal(args);
    contagens++;
    if (contagens === 2) abrirContagens();
    await barreira;
    return total;
  };

  const [resultadoA, resultadoB] = await Promise.all([
    primeira.service.responderAdotado({
      idGrupo: GRUPO,
      msg: mensagem('5511999999993@s.whatsapp.net'),
      grupoContext: primeira.grupoContext,
      acao: 'aceitar',
      opcao: '1',
    }),
    segunda.service.responderAdotado({
      idGrupo: GRUPO,
      msg: mensagem('5511999999993@s.whatsapp.net'),
      grupoContext: segunda.grupoContext,
      acao: 'aceitar',
      opcao: '2',
    }),
  ]);

  const resultados = [resultadoA, resultadoB];
  if (!resultados.some(item =>
    item.status === 'cancelada' && item.motivo === 'pessoa_ja_adotada'
  )) {
    throw new Error('Resultados da corrida: ' + JSON.stringify(resultados.map(item => ({
      status: item.status,
      motivo: item.motivo,
      pedidoStatus: item.pedido?.status,
    }))));
  }
  assert.equal(resultados.filter(item => item.status === 'adocao_concluida').length, 1);
  assert.equal(primeira.filhoRepository.filhos.length, 1);
  assert.equal(
    [pedidoA.pedido.status, pedidoB.pedido.status].filter(status => status === 'aceita').length,
    1
  );
});
