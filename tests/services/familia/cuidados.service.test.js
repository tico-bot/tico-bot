'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  criarCuidadosService,
  normalizarNomeFilho,
} = require('../../../src/services/familia/cuidados.service');
const {
  formatarNomeFilhoParaSelecao,
  selecionarFilhoPorNome,
} = require('../../../src/services/familia/nome-filho');

const GRUPO = '120363000000000101@g.us';
const A = '5511999999991@s.whatsapp.net';
const B = '5511999999992@s.whatsapp.net';
const AGORA = new Date('2026-12-18T16:00:00.000Z');

function criarFilho(id, overrides = {}) {
  return {
    _id: id,
    idGrupo: GRUPO,
    jidA: A,
    jidB: B,
    nome: 'Luna',
    sexo: 'menina',
    felicidade: 60,
    fome: 50,
    sono: 40,
    alegria: 30,
    doente: false,
    descansoAte: null,
    ...overrides,
  };
}

function criarFixture({
  filhos = [criarFilho('filho-1')],
  guardaPorId = {},
  estoque = { papinha: 1, blocos: 1 },
  falharAplicacao = false,
  now = AGORA,
  random = () => 0.999999,
} = {}) {
  const chamadas = {
    listar: [],
    atualizarAtributos: [],
    atualizarGuarda: [],
    aplicar: [],
    iniciarDescanso: [],
    consumir: [],
    devolver: [],
    buscar: [],
  };
  const repositorio = {
    async listarPorResponsavel(args) {
      chamadas.listar.push(args);
      return filhos;
    },
    async aplicarAcaoFamiliaAtomico(args) {
      chamadas.aplicar.push(args);
      if (falharAplicacao) throw new Error('Falha simulada ao actualizar o filho.');
      const filho = filhos.find(item => item._id === args.filhoId);
      if (!filho) return null;
      filho[args.atributo] = Math.min(100, filho[args.atributo] + args.ganho);
      filho[args.campoCooldown] = args.agora;
      return { ...filho };
    },
    async iniciarDescansoAtomico(args) {
      chamadas.iniciarDescanso.push(args);
      const filho = filhos.find(item => item._id === args.filhoId);
      if (!filho || filho.descansoAte) return null;
      filho.descansoAte = args.descansoAte;
      filho.ultimoSono = args.agora;
      return { ...filho };
    },
    async concluirDescansoAtomico() { return null; },
    async consumirItemFamilia(args) {
      chamadas.consumir.push(args);
      if (!(estoque[args.item] > 0)) return null;
      estoque[args.item]--;
      return { item: args.item, idWhatsApp: A, carteira: { idWhatsApp: A } };
    },
    async devolverItemFamilia(args) {
      chamadas.devolver.push(args);
      estoque[args.item] = (estoque[args.item] || 0) + 1;
    },
    async buscarPorId(args) {
      chamadas.buscar.push(args);
      const filho = filhos.find(item => item._id === args.filhoId);
      return filho ? { ...filho } : null;
    },
  };
  const cicloVidaService = {
    async atualizarAtributosFilho(filho) {
      chamadas.atualizarAtributos.push(filho._id);
    },
    async atualizarGuarda(filho) {
      chamadas.atualizarGuarda.push(filho._id);
      return guardaPorId[filho._id] ?? null;
    },
  };
  const identidade = {
    async resolverIdentidadesRemetente() { return [A]; },
    identidadesSeSobrepoem(a, b) { return a.some(id => b.includes(id)); },
  };
  const service = criarCuidadosService({
    filhoRepository: repositorio,
    cicloVidaService,
    identidade,
    now: () => new Date(now),
    random,
  });
  return { service, chamadas, filhos, estoque };
}

test('normaliza nomes ignorando acentos, maiúsculas e espaços repetidos', () => {
  assert.equal(normalizarNomeFilho('  Júlia   Maria '), 'julia maria');
});

test('nomes repetidos podem ser distinguidos por nome completo, origem, data e código curto', () => {
  const filhos = [
    criarFilho('filho-1001', {
      nome: 'Luna',
      nascidoEm: new Date('2026-05-01T00:00:00.000Z'),
    }),
    criarFilho('filho-2002', {
      nome: 'Luna',
      adotado: true,
      adotadoEm: new Date('2026-06-01T00:00:00.000Z'),
    }),
  ];
  const nomeDetalhado = formatarNomeFilhoParaSelecao(filhos[1]);
  const selecao = selecionarFilhoPorNome(filhos, nomeDetalhado);

  assert.match(nomeDetalhado, /adoptivo/u);
  assert.match(nomeDetalhado, /2026-06-01/u);
  assert.match(nomeDetalhado, /ref-/u);
  assert.equal(selecao.status, 'encontrado');
  assert.equal(selecao.filho._id, 'filho-2002');
});

test('alimentar pelo nome escolhe automaticamente um alimento e altera somente a fome', async () => {
  const fixture = criarFixture({ filhos: [criarFilho('filho-1', { nome: 'Maria Clara' })] });

  const resultado = await fixture.service.alimentarFilho({
    idGrupo: GRUPO,
    msg: { key: { participant: A } },
    nomeFilho: 'maria   clara',
  });

  assert.equal(resultado.status, 'acao_concluida');
  assert.equal(resultado.item, 'papinha');
  assert.equal(resultado.filho.fome, 80);
  assert.equal(resultado.filho.felicidade, 60);
  assert.equal(resultado.filho.sono, 40);
  assert.equal(resultado.filho.alegria, 30);
  assert.deepEqual(fixture.chamadas.consumir, [{
    idGrupo: GRUPO,
    identidades: [A],
    item: 'papinha',
  }]);
  assert.equal(fixture.chamadas.aplicar[0].atributo, 'fome');
  assert.equal(fixture.chamadas.aplicar[0].ganho, 30);
  assert.equal(fixture.chamadas.aplicar[0].campoCooldown, 'ultimoAlimento');
});

test('alimentação tenta outros alimentos aleatoriamente até encontrar um disponível', async () => {
  const fixture = criarFixture({
    estoque: { papinha: 0, leiteinfantil: 0, frutas: 1, sopa: 0, refeicao: 0 },
    random: () => 0.2,
  });

  const resultado = await fixture.service.alimentarFilho({
    idGrupo: GRUPO,
    msg: {},
    nomeFilho: 'Luna',
  });

  assert.equal(resultado.status, 'acao_concluida');
  assert.equal(resultado.item, 'frutas');
  assert.deepEqual(fixture.chamadas.consumir.map(chamada => chamada.item), [
    'refeicao',
    'frutas',
  ]);
  assert.equal(fixture.chamadas.aplicar[0].ganho, 25);
});

test('brincar consome um brinquedo e altera somente a alegria', async () => {
  const fixture = criarFixture();

  const resultado = await fixture.service.brincarComFilho({
    idGrupo: GRUPO,
    msg: {},
    nomeFilho: 'Luna',
    item: 'blocos',
  });

  assert.equal(resultado.status, 'acao_concluida');
  assert.equal(resultado.filho.alegria, 50);
  assert.equal(resultado.filho.fome, 50);
  assert.equal(fixture.chamadas.aplicar[0].atributo, 'alegria');
  assert.equal(fixture.chamadas.aplicar[0].ganho, 20);
});

test('carinho altera apenas a felicidade e não consome item', async () => {
  const fixture = criarFixture();

  const resultado = await fixture.service.demonstrarCarinho({
    idGrupo: GRUPO,
    msg: {},
    nomeFilho: 'Luna',
  });

  assert.equal(resultado.status, 'acao_concluida');
  assert.equal(resultado.filho.felicidade, 80);
  assert.equal(fixture.chamadas.consumir.length, 0);
  assert.equal(fixture.chamadas.aplicar[0].atributo, 'felicidade');
  assert.equal(fixture.chamadas.aplicar[0].campoCooldown, 'ultimoCarinho');
});

test('dormir inicia descanso persistido e só promete o ganho para o final', async () => {
  const fixture = criarFixture();

  const resultado = await fixture.service.dormirFilho({
    idGrupo: GRUPO,
    msg: {},
    nomeFilho: 'Luna',
  });

  assert.equal(resultado.status, 'descanso_iniciado');
  assert.equal(resultado.filho.sono, 40);
  assert.equal(
    new Date(resultado.terminaEm).getTime(),
    AGORA.getTime() + 2 * 60 * 60 * 1000
  );
  assert.equal(resultado.ganhoPrevisto, 40);
  assert.equal(fixture.chamadas.iniciarDescanso[0].cooldownMs, 4 * 60 * 60 * 1000);
  assert.equal(fixture.chamadas.consumir.length, 0);
});

test('não consome comida quando não existe alimento no inventário familiar', async () => {
  const fixture = criarFixture({
    estoque: { papinha: 0, leiteinfantil: 0, frutas: 0, sopa: 0, refeicao: 0 },
  });

  const resultado = await fixture.service.alimentarFilho({
    idGrupo: GRUPO,
    msg: {},
    nomeFilho: 'Luna',
  });

  assert.equal(resultado.status, 'item_indisponivel');
  assert.equal(fixture.chamadas.consumir.length, 5);
  assert.equal(fixture.chamadas.aplicar.length, 0);
});

test('devolve o item se a actualização do filho falhar', async () => {
  const fixture = criarFixture({ falharAplicacao: true });

  await assert.rejects(
    fixture.service.alimentarFilho({
      idGrupo: GRUPO,
      msg: {},
      nomeFilho: 'Luna',
      item: 'papinha',
    }),
    /Falha simulada/u
  );

  assert.equal(fixture.chamadas.consumir.length, 1);
  assert.equal(fixture.chamadas.devolver.length, 1);
  assert.equal(fixture.chamadas.devolver[0].idWhatsApp, A);
  assert.equal(fixture.estoque.papinha, 1);
});

test('recusa acção quando a guarda pertence ao outro responsável', async () => {
  const fixture = criarFixture({ guardaPorId: { 'filho-1': B } });

  const resultado = await fixture.service.alimentarFilho({
    idGrupo: GRUPO,
    msg: {},
    nomeFilho: 'Luna',
    item: 'papinha',
  });

  assert.equal(resultado.status, 'guarda_de_outro_responsavel');
  assert.equal(fixture.chamadas.consumir.length, 0);
  assert.equal(fixture.chamadas.aplicar.length, 0);
});

test('não escolhe aleatoriamente quando existem dois filhos com o mesmo nome', async () => {
  const fixture = criarFixture({
    filhos: [
      criarFilho('filho-1', { nome: 'Luna' }),
      criarFilho('filho-2', { nome: 'Luna', adotado: true }),
    ],
  });

  const resultado = await fixture.service.demonstrarCarinho({
    idGrupo: GRUPO,
    msg: {},
    nomeFilho: 'Luna',
  });

  assert.equal(resultado.status, 'nome_ambiguo');
  assert.equal(resultado.filhos.length, 2);
  assert.equal(fixture.chamadas.aplicar.length, 0);
});

test('usa o nome detalhado para direccionar uma acção entre filhos com nomes repetidos', async () => {
  const filhos = [
    criarFilho('filho-1001', { nome: 'Luna' }),
    criarFilho('filho-2002', { nome: 'Luna', adotado: true }),
  ];
  const fixture = criarFixture({ filhos });
  const nomeDetalhado = formatarNomeFilhoParaSelecao(filhos[1]);

  const resultado = await fixture.service.demonstrarCarinho({
    idGrupo: GRUPO,
    msg: {},
    nomeFilho: nomeDetalhado,
  });

  assert.equal(resultado.status, 'acao_concluida');
  assert.equal(resultado.filho._id, 'filho-2002');
  assert.equal(filhos[0].felicidade, 60);
  assert.equal(filhos[1].felicidade, 80);
});

test('exige nome para seleccionar um filho', async () => {
  const fixture = criarFixture();

  const resultado = await fixture.service.demonstrarCarinho({
    idGrupo: GRUPO,
    msg: {},
  });

  assert.equal(resultado.status, 'nome_obrigatorio');
  assert.equal(fixture.chamadas.aplicar.length, 0);
});

test('não aceita item que não pertence ao catálogo da acção', async () => {
  const fixture = criarFixture();

  const resultado = await fixture.service.brincarComFilho({
    idGrupo: GRUPO,
    msg: {},
    nomeFilho: 'Luna',
    item: 'papinha',
  });

  assert.equal(resultado.status, 'item_invalido');
  assert.equal(fixture.chamadas.consumir.length, 0);
});

test('não permite recuperar atributo que já está no máximo', async () => {
  const fixture = criarFixture({
    filhos: [criarFilho('filho-1', { felicidade: 100 })],
  });

  const resultado = await fixture.service.demonstrarCarinho({
    idGrupo: GRUPO,
    msg: {},
    nomeFilho: 'Luna',
  });

  assert.equal(resultado.status, 'atributo_cheio');
  assert.equal(fixture.chamadas.aplicar.length, 0);
});
