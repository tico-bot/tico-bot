'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  criarCicloVidaService,
} = require('../../../src/services/familia').cicloVida;

const GRUPO = '120363000000000101@g.us';
const A = '5511999999991@s.whatsapp.net';
const A_LID = '123456789012345@lid';
const B = '5511999999992@s.whatsapp.net';
const UM_BLOCO = 30 * 60 * 1000;
const UM_DIA = 24 * 60 * 60 * 1000;
const BASE = new Date('2026-12-18T12:00:00.000Z');

function criarIdentidade() {
  const aliases = {
    [A]: [A, A_LID],
    [A_LID]: [A_LID, A],
  };
  const normalizarListaJids = valores => {
    const lista = Array.isArray(valores) ? valores : [valores];
    return [...new Set(lista.filter(value =>
      typeof value === 'string' && /@(s\.whatsapp\.net|lid)$/u.test(value)
    ))];
  };

  return {
    normalizarListaJids,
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
  const filho = {
    idGrupo: GRUPO,
    jidA: A,
    jidB: B,
    felicidade: 100,
    fome: 100,
    sono: 100,
    alegria: 100,
    doente: false,
    guardaAtual: null,
    ultimaTroca: BASE,
    ultimaAtualizacaoAtributos: null,
    saves: 0,
    async save() {
      this.saves++;
      return this;
    },
    ...overrides,
  };
  return filho;
}

function criarServico({
  filhos = [],
  agora = BASE,
  juntos = false,
  scheduleInterval,
  logger = { error() {} },
  repositorioExtra = {},
} = {}) {
  const chamadas = {
    listar: 0,
    casal: [],
    agendador: [],
  };
  const identidade = criarIdentidade();
  const filhoRepository = {
    async listarTodosParaCicloVida(opcoes) {
      chamadas.listar++;
      assert.equal(opcoes.lean, false);
      return filhos;
    },
    async removerVinculosAdotivosDaPessoa(args) {
      chamadas.saida = args;
      return { filhos: [], quantidadeRemovida: 0 };
    },
    ...repositorioExtra,
  };
  const familiaService = {
    async verificarCasalAtivo(args) {
      chamadas.casal.push(args);
      return juntos;
    },
  };
  const agendar = scheduleInterval || ((...args) => {
    chamadas.agendador.push(args);
    return true;
  });
  const service = criarCicloVidaService({
    filhoRepository,
    familiaService,
    identidade,
    now: () => new Date(agora),
    scheduleInterval: agendar,
    logger,
  });
  return { service, chamadas, filhos };
}

test('documento legado recebe marco inicial sem penalização retroactiva', async () => {
  const filho = criarFilho({
    felicidade: 45,
    fome: 30,
    sono: 75,
    alegria: 10,
    ultimaAtualizacaoAtributos: null,
  });
  const fixture = criarServico({ filhos: [filho] });

  const resultado = await fixture.service.atualizarAtributosFilho(filho, BASE);

  assert.deepEqual(resultado, {
    alterado: true,
    inicializado: true,
    blocosAplicados: 0,
    doente: false,
  });
  assert.deepEqual(
    [filho.felicidade, filho.fome, filho.sono, filho.alegria],
    [45, 30, 75, 10]
  );
  assert.equal(filho.ultimaAtualizacaoAtributos.getTime(), BASE.getTime());
  assert.equal(filho.saves, 1);
});

test('aplica um bloco de trinta minutos e marca doença quando felicidade chega a zero', async () => {
  const filho = criarFilho({
    felicidade: 10,
    fome: 20,
    sono: 80,
    alegria: 30,
    ultimaAtualizacaoAtributos: BASE,
  });
  const fixture = criarServico();

  const resultado = await fixture.service.atualizarAtributosFilho(
    filho,
    new Date(BASE.getTime() + UM_BLOCO)
  );

  assert.equal(resultado.blocosAplicados, 1);
  assert.equal(resultado.doente, true);
  assert.equal(filho.felicidade, 0);
  assert.equal(filho.fome, 5);
  assert.equal(filho.sono, 70);
  assert.equal(filho.alegria, 20);
  assert.equal(filho.doente, true);
  assert.equal(filho.ultimaAtualizacaoAtributos.getTime(), BASE.getTime() + UM_BLOCO);
  assert.equal(filho.saves, 1);
});

test('recupera todos os blocos de trinta minutos durante longos períodos offline', async () => {
  const filho = criarFilho({
    felicidade: 100,
    fome: 100,
    sono: 100,
    alegria: 100,
    ultimaAtualizacaoAtributos: BASE,
  });
  const fixture = criarServico();
  const blocos = 7;

  const resultado = await fixture.service.atualizarAtributosFilho(
    filho,
    new Date(BASE.getTime() + blocos * UM_BLOCO + 17 * 60 * 1000)
  );

  assert.equal(resultado.blocosAplicados, blocos);
  assert.deepEqual(
    [filho.felicidade, filho.fome, filho.sono, filho.alegria],
    [30, 0, 30, 30]
  );
  assert.equal(filho.ultimaAtualizacaoAtributos.getTime(), BASE.getTime() + blocos * UM_BLOCO);
});

test('seis horas offline acumulam doze blocos de decaimento', async () => {
  const filho = criarFilho({
    felicidade: 100,
    fome: 100,
    sono: 100,
    alegria: 100,
    ultimaAtualizacaoAtributos: BASE,
  });
  const fixture = criarServico();

  const resultado = await fixture.service.atualizarAtributosFilho(
    filho,
    new Date(BASE.getTime() + 6 * 60 * 60 * 1000)
  );

  assert.equal(resultado.blocosAplicados, 12);
  assert.equal(resultado.doente, true);
  assert.deepEqual(
    [filho.felicidade, filho.fome, filho.sono, filho.alegria],
    [0, 0, 0, 0]
  );
  assert.equal(
    filho.ultimaAtualizacaoAtributos.getTime(),
    BASE.getTime() + 6 * 60 * 60 * 1000
  );
});

test('o descanso suspende a perda de sono durante as duas horas de repouso', async () => {
  const terminaEm = new Date(BASE.getTime() + 2 * 60 * 60 * 1000);
  const filho = criarFilho({
    felicidade: 100,
    fome: 100,
    sono: 50,
    alegria: 100,
    ultimoSono: BASE,
    descansoAte: terminaEm,
    ultimaAtualizacaoAtributos: BASE,
  });
  const fixture = criarServico();

  const resultado = await fixture.service.atualizarAtributosFilho(
    filho,
    new Date(BASE.getTime() + 60 * 60 * 1000)
  );

  assert.equal(resultado.blocosAplicados, 2);
  assert.deepEqual(
    [filho.felicidade, filho.fome, filho.sono, filho.alegria],
    [80, 70, 50, 80]
  );
  assert.equal(filho.descansoAte.getTime(), terminaEm.getTime());
});

test('a conclusão do descanso recupera quarenta pontos e não reaplica os quatro ciclos de sono', async () => {
  const filho = criarFilho({
    _id: 'filho-descanso',
    idGrupo: GRUPO,
    felicidade: 100,
    fome: 100,
    sono: 50,
    alegria: 100,
    ultimoSono: BASE,
    descansoAte: new Date(BASE.getTime() + 2 * 60 * 60 * 1000),
    ultimaAtualizacaoAtributos: BASE,
  });
  const chamadas = [];
  const fixture = criarServico({
    repositorioExtra: {
      async concluirDescansoAtomico(args) {
        chamadas.push(args);
        return { sono: 90, descansoAte: null };
      },
    },
  });

  const resultado = await fixture.service.atualizarAtributosFilho(
    filho,
    new Date(BASE.getTime() + 2 * 60 * 60 * 1000)
  );

  assert.equal(resultado.blocosAplicados, 4);
  assert.equal(resultado.alterado, true);
  assert.deepEqual(
    [filho.felicidade, filho.fome, filho.sono, filho.alegria],
    [60, 40, 90, 60]
  );
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].ganho, 40);
  assert.equal(chamadas[0].perdaSono, 0);
  assert.equal(filho.descansoAte, null);
});

test('o ciclo atrasado desconta apenas os períodos após o fim do descanso', async () => {
  const filho = criarFilho({
    _id: 'filho-descanso-atrasado',
    idGrupo: GRUPO,
    felicidade: 100,
    fome: 100,
    sono: 50,
    alegria: 100,
    ultimoSono: BASE,
    descansoAte: new Date(BASE.getTime() + 2 * 60 * 60 * 1000),
    ultimaAtualizacaoAtributos: BASE,
  });
  const chamadas = [];
  const fixture = criarServico({
    repositorioExtra: {
      async concluirDescansoAtomico(args) {
        chamadas.push(args);
        return {
          sono: Math.min(100, Math.max(0, 50 - args.perdaSono) + args.ganho),
          descansoAte: null,
        };
      },
    },
  });

  await fixture.service.atualizarAtributosFilho(
    filho,
    new Date(BASE.getTime() + 2.5 * 60 * 60 * 1000)
  );

  assert.deepEqual(
    [filho.felicidade, filho.fome, filho.sono, filho.alegria],
    [50, 25, 80, 50]
  );
  assert.equal(chamadas[0].perdaSono, 10);
});

test('não aplica decaimento antes de completar trinta minutos nem quando o relógio recua', async () => {
  const filho = criarFilho({
    felicidade: 80,
    fome: 70,
    sono: 60,
    alegria: 50,
    ultimaAtualizacaoAtributos: BASE,
  });
  const fixture = criarServico();

  const antesDoBloco = await fixture.service.atualizarAtributosFilho(
    filho,
    new Date(BASE.getTime() + UM_BLOCO - 1)
  );
  const relogioRecuado = await fixture.service.atualizarAtributosFilho(
    filho,
    new Date(BASE.getTime() - UM_BLOCO)
  );

  assert.equal(antesDoBloco.alterado, false);
  assert.equal(relogioRecuado.alterado, false);
  assert.equal(filho.saves, 0);
  assert.deepEqual(
    [filho.felicidade, filho.fome, filho.sono, filho.alegria],
    [80, 70, 60, 50]
  );
  assert.equal(filho.ultimaAtualizacaoAtributos.getTime(), BASE.getTime());
});

test('o ciclo inicializa documentos legados e actualiza os restantes isoladamente', async () => {
  const legado = criarFilho({ ultimaAtualizacaoAtributos: null });
  const existente = criarFilho({
    felicidade: 70,
    fome: 70,
    sono: 70,
    alegria: 70,
    ultimaAtualizacaoAtributos: new Date(BASE.getTime() - 2 * UM_BLOCO),
  });
  const fixture = criarServico({ filhos: [legado, existente] });

  const resumo = await fixture.service.processarCicloDeAtributos(BASE);

  assert.deepEqual(resumo, {
    examinados: 2,
    actualizados: 2,
    inicializados: 1,
    blocosAplicados: 2,
    doentes: 0,
    falhas: 0,
  });
  assert.equal(legado.ultimaAtualizacaoAtributos.getTime(), BASE.getTime());
  assert.deepEqual(
    [existente.felicidade, existente.fome, existente.sono, existente.alegria],
    [50, 40, 50, 50]
  );
  assert.equal(fixture.chamadas.listar, 1);
});

test('falha num filho não impede o ciclo de processar os restantes', async () => {
  const falha = criarFilho({
    async save() { throw new Error('Mongo temporariamente indisponível'); },
  });
  const correto = criarFilho();
  const erros = [];
  const fixture = criarServico({
    filhos: [falha, correto],
    logger: { error: (...args) => erros.push(args) },
  });

  const resumo = await fixture.service.processarCicloDeAtributos(BASE);

  assert.equal(resumo.examinados, 2);
  assert.equal(resumo.falhas, 1);
  assert.equal(resumo.actualizados, 1);
  assert.equal(correto.ultimaAtualizacaoAtributos.getTime(), BASE.getTime());
  assert.equal(erros.length, 1);
});

test('casal junto liberta a guarda para ambos os responsáveis', async () => {
  const filho = criarFilho({ guardaAtual: A });
  const fixture = criarServico({ juntos: true });

  const guarda = await fixture.service.atualizarGuarda(
    filho,
    new Map(),
    BASE
  );

  assert.equal(guarda, null);
  assert.equal(filho.guardaAtual, null);
  assert.equal(filho.saves, 1);
  assert.deepEqual(fixture.chamadas.casal[0].identidadesA, [A]);
  assert.deepEqual(fixture.chamadas.casal[0].identidadesB, [B]);
});

test('casal separado inicializa guarda no responsável A', async () => {
  const filho = criarFilho({ guardaAtual: null });
  const fixture = criarServico({ juntos: false });

  const guarda = await fixture.service.atualizarGuarda(
    filho,
    new Map(),
    BASE
  );

  assert.equal(guarda, A);
  assert.equal(filho.guardaAtual, A);
  assert.equal(filho.ultimaTroca.getTime(), BASE.getTime());
  assert.equal(filho.saves, 1);
});

test('casal separado mantém guarda até completar 24 horas', async () => {
  const filho = criarFilho({
    guardaAtual: A,
    ultimaTroca: BASE,
  });
  const fixture = criarServico();

  const guarda = await fixture.service.atualizarGuarda(
    filho,
    new Map(),
    new Date(BASE.getTime() + UM_DIA - 1)
  );

  assert.equal(guarda, A);
  assert.equal(filho.saves, 0);
});

test('casal separado alterna a guarda depois de 24 horas', async () => {
  const filho = criarFilho({
    guardaAtual: A,
    ultimaTroca: BASE,
  });
  const fixture = criarServico();
  const instanteTroca = new Date(BASE.getTime() + UM_DIA);

  const guarda = await fixture.service.atualizarGuarda(
    filho,
    new Map(),
    instanteTroca
  );

  assert.equal(guarda, B);
  assert.equal(filho.guardaAtual, B);
  assert.equal(filho.ultimaTroca.getTime(), instanteTroca.getTime());
  assert.equal(filho.saves, 1);
});

test('guarda registada por LID é reconhecida como o mesmo responsável PN', async () => {
  const filho = criarFilho({
    guardaAtual: A_LID,
    ultimaTroca: BASE,
  });
  const fixture = criarServico();

  const guarda = await fixture.service.atualizarGuarda(
    filho,
    new Map(),
    new Date(BASE.getTime() + 5 * 60 * 1000)
  );

  assert.equal(guarda, A_LID);
  assert.equal(filho.saves, 0);
});

test('reconciliação liberta guarda e não exige metadata de participantes do grupo', async () => {
  const filho = criarFilho({ guardaAtual: B });
  const fixture = criarServico({ juntos: true });

  await fixture.service.atualizarGuarda(filho, new Map(), BASE);

  assert.equal(filho.guardaAtual, null);
  assert.equal(fixture.chamadas.casal.length, 1);
});

test('scheduler central recebe nome, intervalo, não sobreposição e unref', () => {
  const fixture = criarServico();
  const iniciado = fixture.service.iniciarAgendador({ initialDelayMs: 0 });

  assert.equal(iniciado, true);
  assert.equal(fixture.chamadas.agendador.length, 1);
  const [nome, tarefa, intervalo, opcoes] = fixture.chamadas.agendador[0];
  assert.equal(nome, 'familia-life-cycle-attributes');
  assert.equal(typeof tarefa, 'function');
  assert.equal(intervalo, UM_BLOCO);
  assert.equal(opcoes.preventOverlap, true);
  assert.equal(opcoes.unref, true);
  assert.equal(opcoes.initialDelayMs, 0);
});
