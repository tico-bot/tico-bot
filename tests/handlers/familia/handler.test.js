'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarHandlerFamilia } = require('../../../src/handlers/familia');

const GRUPO = '120363000000000101@g.us';
const A = '5511999999991@s.whatsapp.net';
const B = '5511999999992@s.whatsapp.net';

function criarFixture(overrides = {}) {
  const chamadas = {
    mensagens: [],
    nascimento: [],
    adocao: [],
    consulta: [],
    cuidados: [],
    saude: [],
    renomear: [],
    agendador: 0,
  };
  const filho = {
    _id: 'filho-1',
    idGrupo: GRUPO,
    jidA: A,
    jidB: B,
    nome: 'Luna',
    sexo: 'menina',
    personalidade: 'curiosa',
    idade: 2,
    felicidade: 80,
    fome: 70,
    sono: 60,
    alegria: 50,
    doente: false,
    adotado: false,
    guardaAtual: null,
    nascidoEm: new Date('2026-01-01T00:00:00.000Z'),
  };
  const identidade = {
    async resolverIdentidadesRemetente() { return [A]; },
    normalizarListaJids(values) {
      return [...new Set((Array.isArray(values) ? values : [values])
        .filter(value => typeof value === 'string' && value.includes('@')))];
    },
    identidadesSeSobrepoem(a, b) {
      return a.some(id => b.includes(id));
    },
  };
  const grupoContext = {
    async resolverJidMencao(id) { return id === A || id === B ? id : null; },
    async estaNoGrupo(id) { return id === A || id === B; },
    async obterNomeParticipante(id) { return id === B ? 'Responsável B' : 'Responsável A'; },
  };

  const services = {
    familiaService: {
      async obterVisaoDoParticipante(args) {
        chamadas.consulta.push(args);
        return {
          idGrupo: GRUPO,
          identidadesParticipante: [A],
          casalAtual: null,
          filhos: [filho],
          nucleos: [{
            chave: A + '|' + B,
            jidA: A,
            jidB: B,
            relacionamentoAtual: true,
            familiaAdotiva: false,
            possuiFilhos: true,
          }],
          familiasAdotivas: [],
          filhosDoParticipante: [filho],
          filhosDoCasalAtual: [filho],
        };
      },
    },
    cicloVidaService: {
      async atualizarAtributosFilho() {},
      async atualizarGuarda() { return null; },
      iniciarAgendador() { chamadas.agendador++; return 'job-familia'; },
    },
    nascimentoService: {
      async tentarNascimento(args) {
        chamadas.nascimento.push(args);
        return { status: 'cooldown', restanteMs: 60000 };
      },
    },
    adocaoService: {
      async criarSolicitacao(args) {
        chamadas.adocao.push({ metodo: 'criar', args });
        return {
          status: 'pedido_criado',
          pedido: {
            _id: 'pedido-1',
            solicitanteId: A,
            parceiroId: B,
            nome: 'Luna',
            sexo: 'menina',
            expiresAt: new Date(),
          },
        };
      },
      async responderAdotado(args) {
        chamadas.adocao.push({ metodo: 'responderAdotado', args });
        return { status: 'nenhum_pedido_pendente' };
      },
      async aprovarResponsavel(args) {
        chamadas.adocao.push({ metodo: 'aprovarResponsavel', args });
        return {
          status: 'adocao_concluida',
          pedido: { solicitanteId: A, parceiroId: B },
          filho: { nome: 'Luna', adotado: true },
        };
      },
      async cancelarOuRecusar(args) {
        chamadas.adocao.push({ metodo: 'cancelarOuRecusar', args });
        return { status: 'cancelada' };
      },
    },
    cuidadosService: {
      async cuidarFilhos(args) {
        chamadas.cuidados.push(args);
        return {
          status: 'concluido',
          aplicados: 1,
          bloqueados: 0,
          resultados: [{
            status: 'cuidado_aplicado',
            filho: { ...filho, felicidade: 100, fome: 95, sono: 80, alegria: 70 },
          }],
        };
      },
    },
    saudeService: {
      async comprarRemedio(args) {
        chamadas.saude.push(args);
        return {
          status: 'curado',
          custo: 300,
          carteira: { gold: 700 },
          filho: { ...filho, doente: false, felicidade: 60, fome: 60, sono: 60, alegria: 60 },
        };
      },
    },
    filhoService: {
      async renomearFilho(args) {
        chamadas.renomear.push(args);
        return {
          status: 'renomeado',
          filho: { ...filho, nome: args.novoNome },
        };
      },
    },
  };

  const enviarMensagemTico = async (sock, jid, payload, opcoes) => {
    chamadas.mensagens.push({ sock, jid, payload, opcoes });
    return payload;
  };

  const handler = criarHandlerFamilia({
    ...services,
    identidade,
    filhoRepository: {
      async listarPorResponsavel() { return [filho]; },
    },
    adocaoRepository: {},
    obterRelacionamentos: () => new Map([['relacionamentos', true]]),
    enviarMensagemTico,
    criarContextoGrupo: async () => grupoContext,
    logger: { error() {} },
    ...overrides,
  });

  return { handler, chamadas, filho, grupoContext };
}

function mensagem(texto = '') {
  return {
    key: { participant: A, remoteJid: GRUPO },
    message: { extendedTextMessage: { text: texto } },
  };
}

test('a fachada exporta os sete comandos e o agendador de ciclo de vida', () => {
  const fixture = criarFixture();
  for (const nome of [
    'handleTentarFilho',
    'handleAdotarFilho',
    'handleVerFilho',
    'handleFamilia',
    'handleCuidarFilho',
    'handleRemedioFilho',
    'handleRenomearFilho',
    'iniciarAgendador',
  ]) {
    assert.equal(typeof fixture.handler[nome], 'function', nome);
  }
});

test('!tentarfilho encaminha para o serviço e formata cooldown', async () => {
  const fixture = criarFixture();
  const sock = {};

  await fixture.handler.handleTentarFilho(sock, mensagem('!tentarfilho'), GRUPO);

  assert.equal(fixture.chamadas.nascimento.length, 1);
  assert.equal(fixture.chamadas.nascimento[0].idGrupo, GRUPO);
  assert.equal(fixture.chamadas.nascimento[0].relacionamentos.has('relacionamentos'), true);
  assert.match(fixture.chamadas.mensagens[0].payload.text, /AGUARDE UM POUCO/u);
  assert.equal(fixture.chamadas.mensagens[0].opcoes.quoted.key.participant, A);
});

test('!adotarfilho cria pedido e apresenta os dois responsáveis', async () => {
  const fixture = criarFixture();

  await fixture.handler.handleAdotarFilho(
    {},
    mensagem('!adotarfilho Luna'),
    GRUPO,
    '!adotarfilho Luna'
  );

  assert.equal(fixture.chamadas.adocao[0].metodo, 'criar');
  assert.equal(fixture.chamadas.adocao[0].args.nome, 'Luna');
  assert.equal(fixture.chamadas.adocao[0].args.idGrupo, GRUPO);
  assert.match(fixture.chamadas.mensagens[0].payload.text, /ADOÇÃO SOLICITADA/u);
  assert.deepEqual(fixture.chamadas.mensagens[0].payload.mentions, [A, B]);
});

test('!adotarfilho aceitar encaminha para consentimento e depois aprovação do parceiro', async () => {
  const fixture = criarFixture();

  await fixture.handler.handleAdotarFilho(
    {},
    mensagem('!adotarfilho aceitar'),
    GRUPO,
    '!adotarfilho aceitar'
  );

  assert.deepEqual(
    fixture.chamadas.adocao.map(item => item.metodo),
    ['responderAdotado', 'aprovarResponsavel']
  );
  assert.match(fixture.chamadas.mensagens[0].payload.text, /ADOÇÃO CONFIRMADA/u);
});

test('!adotarfilho cancelar usa a transição de cancelamento do service', async () => {
  const fixture = criarFixture();

  await fixture.handler.handleAdotarFilho(
    {},
    mensagem('!adotarfilho cancelar'),
    GRUPO,
    '!adotarfilho cancelar'
  );

  assert.equal(fixture.chamadas.adocao[0].metodo, 'cancelarOuRecusar');
  assert.equal(fixture.chamadas.adocao[0].args.acao, 'cancelar');
  assert.match(fixture.chamadas.mensagens[0].payload.text, /cancelado/u);
});

test('!filho e !familia usam visão de domínio e metadata segura de menções', async () => {
  const fixture = criarFixture();

  await fixture.handler.handleVerFilho({}, mensagem('!filho'), GRUPO);
  await fixture.handler.handleFamilia({}, mensagem('!familia'), GRUPO);

  assert.equal(fixture.chamadas.consulta.length, 2);
  assert.match(fixture.chamadas.mensagens[0].payload.text, /SEUS FILHOS/u);
  assert.match(fixture.chamadas.mensagens[1].payload.text, /SUA FAMÍLIA/u);
  assert.deepEqual(fixture.chamadas.mensagens[1].payload.mentions, [A, B]);
});

test('!cuidarfilho e !remediofil encaminham aos serviços e apresentam Prata', async () => {
  const fixture = criarFixture();

  await fixture.handler.handleCuidarFilho({}, mensagem('!cuidarfilho'), GRUPO);
  await fixture.handler.handleRemedioFilho({}, mensagem('!remediofil'), GRUPO);

  assert.equal(fixture.chamadas.cuidados.length, 1);
  assert.equal(fixture.chamadas.saude.length, 1);
  assert.match(fixture.chamadas.mensagens[0].payload.text, /CUIDANDO DOS FILHOS/u);
  assert.match(fixture.chamadas.mensagens[1].payload.text, /prata/u);
  assert.match(fixture.chamadas.mensagens[1].payload.text, /Luna/u);
});

test('!renomearfilho utiliza a operação de domínio do FilhoService', async () => {
  const fixture = criarFixture();

  await fixture.handler.handleRenomearFilho(
    {},
    mensagem('!renomearfilho Theo'),
    GRUPO,
    'Theo'
  );

  assert.equal(fixture.chamadas.renomear.length, 1);
  assert.equal(fixture.chamadas.renomear[0].filhoId, 'filho-1');
  assert.equal(fixture.chamadas.renomear[0].novoNome, 'Theo');
  assert.match(fixture.chamadas.mensagens[0].payload.text, /NOME ATUALIZADO/u);
});

test('o novo handler expõe a activação explícita do scheduler de ciclo de vida', () => {
  const fixture = criarFixture();

  assert.equal(fixture.handler.iniciarAgendador(), 'job-familia');
  assert.equal(fixture.chamadas.agendador, 1);
});

test('!remediofil mostra o saldo real quando faltam Pratas', async () => {
  const fixture = criarFixture({
    saudeService: {
      async comprarRemedio() {
        return {
          status: 'saldo_insuficiente',
          custo: 300,
          carteira: { gold: 125 },
          unidadeApresentacao: 'Prata',
        };
      },
    },
  });

  await fixture.handler.handleRemedioFilho({}, mensagem('!remediofil'), GRUPO);

  const texto = fixture.chamadas.mensagens[0].payload.text;
  assert.match(texto, /300 prata/u);
  assert.match(texto, /125 prata/u);
});
