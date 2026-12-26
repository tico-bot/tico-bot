'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const FazendaGrupo = require('../../../../src/models/FazendaGrupo');
const {
  criarServicoInventario,
  criarHandlerInvFazenda,
  _helpers,
} = require('../../../../src/handlers/diversao/economia/fazenda-inventario');

const GRUPO = '120363000000000000@g.us';
const PN = '5565993354137@s.whatsapp.net';
const LID = '123456789012345@lid';
const INICIO = new Date('2026-12-26T12:00:00.000Z');
const MATURACAO = new Date('2026-12-26T13:00:00.000Z');
const AGORA = new Date('2026-12-26T12:30:00.000Z');
const CONTEXTO = { userId: PN, groupId: GRUPO, aliasesIdentidade: [PN, LID] };

function criarModelo(fazendas = []) {
  const estado = { consultas: 0, filtro: null, gravacoes: 0 };
  const Model = {
    criarCanteirosVazios: FazendaGrupo.criarCanteirosVazios,
    find(filtro) {
      estado.consultas += 1;
      estado.filtro = filtro;
      return { lean: async () => structuredClone(fazendas) };
    },
    async updateOne() { estado.gravacoes += 1; },
    async findOneAndUpdate() { estado.gravacoes += 1; },
  };
  return { Model, estado };
}

function criarCanteiro(numero, culturaKey, plantadaEm, maturacaoEm, overrides = {}) {
  return {
    numero,
    estado: 'plantado',
    plantioId: 'plantio-' + numero,
    culturaKey,
    plantadaEm,
    maturacaoEm,
    custoSementes: 80,
    recompensaBruta: 220,
    xpRecompensa: 14,
    ...overrides,
  };
}

function criarServico(fazendas = [], overrides = {}) {
  const { Model, estado } = criarModelo(fazendas);
  const servico = criarServicoInventario({
    FazendaGrupo: Model,
    resolverContextoFazenda: async () => CONTEXTO,
    agora: () => AGORA,
    ...overrides,
  });
  return { servico, estado };
}

test('agrupa culturas e mostra somente quantidade, canteiros e progresso', () => {
  const linhas = _helpers.montarInventario({
    canteiros: [
      criarCanteiro(1, 'milho', INICIO, MATURACAO),
      criarCanteiro(2, 'milho', new Date('2026-12-26T11:00:00.000Z'), new Date('2026-12-26T12:00:00.000Z')),
      { numero: 3, estado: 'vazio' },
    ],
  }, AGORA, '!');
  const texto = linhas.join('\n');

  assert.match(texto, /Culturas plantadas: \*2\*/u);
  assert.match(texto, /Canteiros livres: \*1\/3\*/u);
  assert.match(texto, /Milho × \*2\*/u);
  assert.match(texto, /Canteiro 1 · 50% · 30min/u);
  assert.match(texto, /Canteiro 2 · ✅ Pronta/u);
  assert.doesNotMatch(texto, /Investimento|Recompensa bruta|Experiência prevista|TOTAL DO INVENTÁRIO/u);
});

test('mostra as sementes compradas mesmo sem nenhuma cultura plantada', () => {
  const linhas = _helpers.montarInventario({
    sementes: { batata: 2, milho: 1 },
    canteiros: FazendaGrupo.criarCanteirosVazios(),
  }, AGORA, '!');
  const texto = linhas.join('\n');

  assert.match(texto, /Sementes: \*3\*/u);
  assert.match(texto, /Batata × \*2\*/u);
  assert.match(texto, /Milho × \*1\*/u);
  assert.match(texto, /Plantar: \*!plantar milho\*/u);
  assert.match(texto, /Canteiros livres: \*3\/3\*/u);
});

test('mostra o inventário vazio sem criar sementes ou alterar canteiros', () => {
  const linhas = _helpers.montarInventario({
    canteiros: FazendaGrupo.criarCanteirosVazios(),
  }, AGORA, '!');
  const texto = linhas.join('\n');

  assert.match(texto, /Sementes: \*0\*/u);
  assert.match(texto, /Culturas plantadas: \*0\*/u);
  assert.match(texto, /Canteiros livres: \*3\/3\*/u);
  assert.match(texto, /Inventário vazio/u);
  assert.match(texto, /Comprar: \*!lojasementes\*/u);
  assert.doesNotMatch(texto, /consultar progresso|quantidade/u);
});

test('distingue canteiros em processamento e dados de maturação inválidos', () => {
  const linhas = _helpers.montarInventario({
    canteiros: [
      { numero: 1, estado: 'colhendo', culturaKey: 'milho', custoSementes: 80, recompensaBruta: 220, xpRecompensa: 14 },
      criarCanteiro(2, 'batata', null, null),
      { numero: 3, estado: 'vazio' },
    ],
  }, AGORA, '!');
  const texto = linhas.join('\n');

  assert.match(texto, /Culturas plantadas: \*2\*/u);
  assert.match(texto, /🔄 Processando/u);
  assert.match(texto, /⚠️ A verificar/u);
  assert.doesNotMatch(texto, /inventário vazio|recompensa bruta|experiência prevista/u);
});

test('consulta os canteiros usando os aliases PN/LID confirmados e não grava dados', async () => {
  const fazenda = {
    _id: 'fazenda-1',
    idWhatsApp: PN,
    idGrupo: GRUPO,
    aliasesIdentidade: [PN, LID],
    canteiros: [criarCanteiro(1, 'milho', INICIO, MATURACAO)],
  };
  const { servico, estado } = criarServico([fazenda]);
  const resultado = await servico.consultar(
    { key: { remoteJid: GRUPO, participant: LID } },
    GRUPO
  );

  assert.match(resultado.linhas.join('\n'), /Milho × \*1\*/u);
  assert.deepEqual(estado.filtro.$or, [
    { idWhatsApp: { $in: [PN, LID] } },
    { aliasesIdentidade: { $in: [PN, LID] } },
  ]);
  assert.equal(estado.consultas, 1);
  assert.equal(estado.gravacoes, 0);
});

test('utilizador sem registo recebe inventário vazio sem criação de documento', async () => {
  const { servico, estado } = criarServico([]);
  const resultado = await servico.consultar(
    { key: { remoteJid: GRUPO, participant: PN } },
    GRUPO
  );

  assert.match(resultado.linhas.join('\n'), /Inventário vazio/u);
  assert.match(resultado.linhas.join('\n'), /Sementes: \*0\*/u);
  assert.equal(estado.gravacoes, 0);
});

test('handler envia o inventário com a mensagem original citada', async () => {
  const fazenda = {
    _id: 'fazenda-1',
    idWhatsApp: PN,
    idGrupo: GRUPO,
    aliasesIdentidade: [PN, LID],
    canteiros: [criarCanteiro(1, 'milho', INICIO, MATURACAO)],
  };
  const { Model } = criarModelo([fazenda]);
  const handle = criarHandlerInvFazenda({
    FazendaGrupo: Model,
    resolverContextoFazenda: async () => CONTEXTO,
    agora: () => AGORA,
  });
  const msg = { key: { remoteJid: GRUPO, participant: PN } };
  const enviados = [];
  const sock = { async sendMessage(...args) { enviados.push(args); } };

  await handle(sock, msg, GRUPO, '!');

  assert.equal(enviados.length, 1);
  assert.equal(enviados[0][2].quoted, msg);
  const texto = enviados[0][1].text;
  const linhas = texto.split(String.fromCharCode(10));
  assert.match(texto, /INVENTÁRIO/u);
  assert.match(texto, /^┋🌽 Milho × \*1\*$/mu);
  assert.match(texto, /^┋  └ Canteiro 1 · 50% · 30min$/mu);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)), 'o rodapé deve alinhar com a moldura');
  assert.doesNotMatch(texto, /Investimento|Recompensa bruta|Experiência prevista|TOTAL DO INVENTÁRIO/u);
});


test('inventário também lê o estoque quando o Mongoose o entrega como Map', () => {
  const linhas = _helpers.montarInventario({
    sementes: new Map([['batata', 2]]),
    canteiros: FazendaGrupo.criarCanteirosVazios(),
  }, AGORA, '!');
  const texto = linhas.join('\n');

  assert.match(texto, /Sementes: \*2\*/u);
  assert.match(texto, /Batata × \*2\*/u);
});
