'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarHandlerConsultas } = require('../../../src/handlers/familia/consultas');

const GROUP = '120363000000000101@g.us';
const PAI_A = '5511999999991@s.whatsapp.net';
const PAI_B = '5511999999992@s.whatsapp.net';

function criarFilho(overrides = {}) {
  return {
    _id: 'filho-' + Math.random().toString(16).slice(2),
    idGrupo: GROUP,
    jidA: PAI_A,
    jidB: PAI_B,
    nome: 'Luna',
    sexo: 'menina',
    personalidade: 'curiosa 🔍',
    idade: 1,
    nascidoEm: new Date('2026-12-01T12:00:00.000Z'),
    adotado: false,
    adotadoUsuarioId: null,
    doente: false,
    ...overrides,
  };
}

async function executarFamilia(_t, {
  remetente = PAI_A,
  filhos = [],
  nucleos = [{
    jidA: PAI_A,
    jidB: PAI_B,
    relacionamentoAtual: true,
    familiaAdotiva: false,
    possuiFilhos: true,
  }],
  casalAtual = { tipo: 'casamento' },
  participantes = null,
} = {}) {
  const enviados = [];
  const membrosDoGrupo = new Set(participantes || [PAI_A, PAI_B, remetente]);
  const visao = {
    idGrupo: GROUP,
    identidadesParticipante: [remetente],
    casalAtual,
    nucleos,
    filhos,
  };
  const identidade = {
    async resolverIdentidadesRemetente() {
      return [remetente];
    },
    identidadesSeSobrepoem(idsA, idsB) {
      const a = new Set(Array.isArray(idsA) ? idsA : [idsA]);
      return (Array.isArray(idsB) ? idsB : [idsB]).some(id => a.has(id));
    },
  };
  const handler = criarHandlerConsultas({
    familiaService: {
      async obterVisaoDoParticipante() {
        return visao;
      },
    },
    filhoService: {
      async renomearFilho() {
        return { status: 'nao_encontrado' };
      },
    },
    cicloVidaService: {
      async atualizarAtributosFilho() {},
      async atualizarGuarda() {},
    },
    filhoRepository: {},
    identidade,
    criarContextoGrupo: async () => ({
      async resolverJidMencao(jid) {
        return membrosDoGrupo.has(jid) ? jid : null;
      },
    }),
    enviarMensagemTico: async (sock, jid, payload, options) => {
      enviados.push({ jid, payload, options });
      return {};
    },
    logger: { error() {} },
  });

  const msg = {
    key: { remoteJid: GROUP, participant: remetente },
    message: { conversation: '!familia' },
  };
  await handler.handleFamilia({}, msg, GROUP);

  assert.equal(enviados.length, 1);
  const texto = enviados[0].payload.text;
  assert.doesNotMatch(texto, /┋•\s+┋/u, 'o formatador central deve aplicar apenas um marcador por linha');
  return { texto, mentions: enviados[0].payload.mentions || [] };
}

test('!familia mostra o casal actual e os filhos do núcleo', async t => {
  const filha = criarFilho();
  const { texto, mentions } = await executarFamilia(t, {
    filhos: [filha],
  });

  assert.match(texto, /SUA FAMÍLIA/u);
  assert.match(texto, /RESPONSÁVEIS E VÍNCULOS/u);
  assert.match(texto, /Casamento activo/u);
  assert.ok(texto.includes('@' + PAI_A.split('@')[0]));
  assert.ok(texto.includes('@' + PAI_B.split('@')[0]));
  assert.deepEqual(new Set(mentions), new Set([PAI_A, PAI_B]));
  assert.match(texto, /FILHOS \(1\)/u);
  assert.match(texto, /Luna/u);
  assert.match(texto, /biológico/u);
});

test('!familia mantém os filhos e os dois responsáveis após a separação', async t => {
  const filho = criarFilho({ nome: 'Theo', sexo: 'menino' });
  const { texto, mentions } = await executarFamilia(t, {
    casalAtual: null,
    nucleos: [{
      jidA: PAI_A,
      jidB: PAI_B,
      relacionamentoAtual: false,
      familiaAdotiva: false,
      possuiFilhos: true,
    }],
    filhos: [filho],
  });

  assert.match(texto, /Responsáveis pelos filhos/u);
  assert.ok(texto.includes('@' + PAI_A.split('@')[0]));
  assert.ok(texto.includes('@' + PAI_B.split('@')[0]));
  assert.match(texto, /Theo/u);
  assert.deepEqual(new Set(mentions), new Set([PAI_A, PAI_B]));
});

test('!familia mostra os pais adotivos e os irmãos de uma pessoa adoptada', async t => {
  const adotado = '5511999999993@s.whatsapp.net';
  const registroAdocao = criarFilho({
    _id: 'adocao-pessoa',
    nome: 'Caio',
    sexo: 'pessoa',
    adotado: true,
    adotadoUsuarioId: adotado,
  });
  const irmao = criarFilho({
    _id: 'irmao-biologico',
    nome: 'Luna',
    sexo: 'menina',
  });
  const { texto, mentions } = await executarFamilia(t, {
    remetente: adotado,
    casalAtual: null,
    nucleos: [{
      jidA: PAI_A,
      jidB: PAI_B,
      relacionamentoAtual: false,
      familiaAdotiva: true,
      possuiFilhos: true,
    }],
    filhos: [registroAdocao, irmao],
  });

  assert.match(texto, /Família adoptiva/u);
  assert.ok(texto.includes('@' + PAI_A.split('@')[0]));
  assert.ok(texto.includes('@' + PAI_B.split('@')[0]));
  assert.match(texto, /Caio/u);
  assert.ok(texto.includes('@' + adotado.split('@')[0]));
  assert.deepEqual(new Set(mentions), new Set([PAI_A, PAI_B, adotado]));
  assert.match(texto, /Luna/u);
});

test('!familia não marca a pessoa adoptada quando ela não participa do grupo', async t => {
  const adotado = '5511999999993@s.whatsapp.net';
  const filhoAdotivo = criarFilho({
    nome: 'Caio',
    adotado: true,
    adotadoUsuarioId: adotado,
  });
  const { texto, mentions } = await executarFamilia(t, {
    filhos: [filhoAdotivo],
    participantes: [PAI_A, PAI_B],
  });

  assert.match(texto, /Caio/u);
  assert.ok(!texto.includes('@' + adotado.split('@')[0]));
  assert.deepEqual(new Set(mentions), new Set([PAI_A, PAI_B]));
});
