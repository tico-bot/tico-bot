'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const FazendaGrupo = require('../../../../src/models/FazendaGrupo');
const {
  criarServicoPainel,
  _helpers,
} = require('../../../../src/handlers/diversao/economia/fazenda-painel');

const GRUPO = '120363000000000000@g.us';
const PN = '5565993354137@s.whatsapp.net';
const LID = '123456789012345@lid';
const INICIO = new Date('2026-12-26T12:00:00.000Z');
const MATURACAO = new Date('2026-12-26T13:00:00.000Z');
const CONTEXTO = {
  userId: PN,
  groupId: GRUPO,
  aliasesIdentidade: [PN, LID],
};

function criarModelo(fazendas = []) {
  const estado = { consultas: 0, filtro: null, gravacoes: 0 };
  const Model = {
    criarCanteirosVazios: FazendaGrupo.criarCanteirosVazios,
    find(filtro) {
      estado.consultas += 1;
      estado.filtro = filtro;
      return {
        async lean() {
          return structuredClone(fazendas);
        },
      };
    },
    async updateOne() { estado.gravacoes += 1; },
    async findOneAndUpdate() { estado.gravacoes += 1; },
  };
  return { Model, estado };
}

function criarServico(fazendas = [], overrides = {}) {
  const { Model, estado } = criarModelo(fazendas);
  const servico = criarServicoPainel({
    FazendaGrupo: Model,
    resolverContextoFazenda: async () => CONTEXTO,
    agora: () => new Date('2026-12-26T12:30:00.000Z'),
    ...overrides,
  });
  return { servico, estado };
}

test('normaliza sempre três canteiros pela numeração, mesmo com ordem irregular', () => {
  const canteiros = [
    { numero: 3, estado: 'plantado', plantioId: 'c3' },
    { numero: 1, estado: 'vazio' },
  ];
  const resultado = _helpers.normalizarCanteiros({ canteiros });

  assert.equal(resultado.length, 3);
  assert.deepEqual(resultado.map(item => item.numero), [1, 2, 3]);
  assert.equal(resultado[0].estado, 'vazio');
  assert.equal(resultado[1].estado, 'vazio');
  assert.equal(resultado[2].plantioId, 'c3');
});

test('calcula progresso, barra e tempo restante de uma cultura em maturação', () => {
  const resultado = _helpers.calcularProgresso({
    plantadaEm: INICIO,
    maturacaoEm: MATURACAO,
  }, new Date('2026-12-26T12:30:00.000Z'));

  assert.equal(resultado.valido, true);
  assert.equal(resultado.percentual, 50);
  assert.equal(resultado.restanteMs, 30 * 60 * 1000);
  assert.equal(resultado.pronta, false);
  assert.equal(resultado.barra, '▰▰▰▰▰▱▱▱▱▱');
});

test('identifica maturação concluída sem apresentar tempo restante negativo', () => {
  const resultado = _helpers.calcularProgresso({
    plantadaEm: INICIO,
    maturacaoEm: MATURACAO,
  }, new Date('2026-12-26T14:00:00.000Z'));

  assert.equal(resultado.valido, true);
  assert.equal(resultado.percentual, 100);
  assert.equal(resultado.restanteMs, 0);
  assert.equal(resultado.pronta, true);
  assert.equal(resultado.barra, '▰'.repeat(10));
});

test('não inventa progresso quando as datas da plantação são inválidas', () => {
  const resultado = _helpers.calcularProgresso({
    plantadaEm: null,
    maturacaoEm: null,
  }, new Date());

  assert.equal(resultado.valido, false);
  assert.equal(resultado.pronta, false);
  assert.equal(resultado.restanteMs, null);
});

test('apresenta canteiros vazios como livres e indica como plantar', () => {
  const linhas = _helpers.formatarCanteiro({
    numero: 2,
    estado: 'vazio',
  }, INICIO, '!');

  assert.match(linhas.join('\n'), /CANTEIRO 2.*LIVRE/u);
  assert.match(linhas.join('\n'), /!plantar <cultura>/u);
});

test('apresenta plantação madura como pronta para colher', () => {
  const linhas = _helpers.formatarCanteiro({
    numero: 1,
    estado: 'plantado',
    culturaKey: 'milho',
    plantadaEm: INICIO,
    maturacaoEm: MATURACAO,
  }, new Date('2026-12-26T14:00:00.000Z'), '!');

  assert.match(linhas.join('\n'), /Pronta para colher/u);
  assert.match(linhas.join('\n'), /!colher/u);
  assert.match(linhas.join('\n'), /100%/u);
});

test('painel mostra os três canteiros e encaminha à compra de sementes', () => {
  const linhas = _helpers.montarLinhasPainel(
    { canteiros: FazendaGrupo.criarCanteirosVazios() },
    INICIO,
    '!'
  );
  const texto = linhas.join('\n');

  assert.match(texto, /0\/3 canteiros/u);
  assert.match(texto, /CANTEIRO 1/u);
  assert.match(texto, /CANTEIRO 2/u);
  assert.match(texto, /CANTEIRO 3/u);
  assert.match(texto, /Após comprar, plantar:.*!plantar milho 2/u);
  assert.match(texto, /!colher/u);
  assert.match(texto, /!lojasementes/u);
  assert.match(texto, /A sua Fazenda ainda está vazia/u);
  assert.doesNotMatch(texto, /CATÁLOGO DE CULTURAS/u);
  assert.doesNotMatch(texto, /sementes: 80 Pratas/u);
  assert.doesNotMatch(texto, /base bruta: 220 Pratas/u);
  assert.equal(linhas.filter(linha => linha.startsWith('• ')).length, 0);
});

test('não conta datas inválidas como culturas em maturação nem agenda maturação falsa', () => {
  const linhas = _helpers.montarLinhasPainel({
    canteiros: [{
      numero: 1,
      estado: 'plantado',
      culturaKey: 'milho',
      plantadaEm: null,
      maturacaoEm: null,
    }],
  }, new Date('2026-12-26T12:30:00.000Z'), '!');
  const texto = linhas.join('\n');

  assert.match(texto, /A verificar: \*1\*/u);
  assert.match(texto, /horário desta plantação/u);
  assert.doesNotMatch(texto, /Próxima maturação/u);
});

test('o painel calcula o tempo restante e prevê a maturação no fuso central do Tico', () => {
  const fazenda = {
    canteiros: [{
      numero: 1,
      estado: 'plantado',
      culturaKey: 'milho',
      plantadaEm: INICIO,
      maturacaoEm: MATURACAO,
    }],
  };
  const linhas = _helpers.montarLinhasPainel(fazenda, new Date('2026-12-26T12:30:00.000Z'), '!');
  const texto = linhas.join('\n');

  assert.match(texto, /50%/u);
  assert.match(texto, /30min/u);
  assert.match(texto, /26\/12\/2026/u);
  assert.match(texto, /Canteiro 1/u);
});

test('consulta uma Fazenda por aliases PN/LID e não cria ou altera registos', async () => {
  const fazenda = {
    _id: 'fazenda-1',
    idWhatsApp: PN,
    idGrupo: GRUPO,
    aliasesIdentidade: [PN, LID],
    canteiros: FazendaGrupo.criarCanteirosVazios(),
  };
  const { servico, estado } = criarServico([fazenda]);
  const resultado = await servico.consultar(
    { key: { remoteJid: GRUPO, participant: LID } },
    GRUPO
  );

  assert.equal(resultado.fazenda._id, 'fazenda-1');
  assert.deepEqual(estado.filtro.$or, [
    { idWhatsApp: { $in: [PN, LID] } },
    { aliasesIdentidade: { $in: [PN, LID] } },
  ]);
  assert.equal(estado.consultas, 1);
  assert.equal(estado.gravacoes, 0);
});

test('utilizador sem Fazenda vê três canteiros livres sem criar documento', async () => {
  const { servico, estado } = criarServico([]);
  const resultado = await servico.consultar(
    { key: { remoteJid: GRUPO, participant: PN } },
    GRUPO
  );

  assert.equal(resultado.linhas.filter(linha => /CANTEIRO \d/u.test(linha)).length, 3);
  assert.match(resultado.linhas.join('\n'), /0\/3 canteiros/u);
  assert.equal(estado.gravacoes, 0);
});

test('bloqueia a consulta quando encontra mais de uma Fazenda para os aliases', async () => {
  const fazendas = [
    { _id: 'fazenda-1', canteiros: FazendaGrupo.criarCanteirosVazios() },
    { _id: 'fazenda-2', canteiros: FazendaGrupo.criarCanteirosVazios() },
  ];
  const { servico } = criarServico(fazendas);

  await assert.rejects(
    servico.consultar({ key: { remoteJid: GRUPO, participant: PN } }, GRUPO),
    error => error.code === 'TICO_FAZENDA_IDENTIDADE_AMBIGUA'
  );
});

test('o filtro da consulta exige o grupo e todos os aliases confirmados', () => {
  const filtro = _helpers.criarFiltroConsulta(CONTEXTO);

  assert.equal(filtro.idGrupo, GRUPO);
  assert.deepEqual(filtro.$or[0], { idWhatsApp: { $in: [PN, LID] } });
  assert.deepEqual(filtro.$or[1], { aliasesIdentidade: { $in: [PN, LID] } });
});
