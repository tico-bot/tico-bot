'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Filho = require('../../../src/models/Filho');
const Usuario = require('../../../src/models/Usuario');
const LidMapping = require('../../../src/models/LidMapping');
const { handleFamilia } = require('../../../src/handlers/diversao/filhos');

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
    nascidoEm: new Date('2026-12-01T12:00:00.000Z'),
    adotado: false,
    adotadoUsuarioId: null,
    doente: false,
    ...overrides,
  };
}

async function executarFamilia(t, {
  remetente = PAI_A,
  usuarios = {},
  filhos = [],
  filhosDoParticipante = [],
  adocoes = [],
  participantes = null,
} = {}) {
  const originais = {
    usuarioFindOne: Usuario.findOne,
    filhoFind: Filho.find,
    lidFind: LidMapping.find,
  };

  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [],
  });

  Usuario.findOne = query => ({
    lean: async () => usuarios[query.idWhatsApp] || null,
  });

  Filho.find = query => ({
    sort: async () => {
      if (Object.prototype.hasOwnProperty.call(query, 'adotadoUsuarioId')) return adocoes;
      if (query._id === null) return [];
      if (query.$or?.some(condicao =>
        condicao.jidA?.$in?.includes(remetente) || condicao.jidB?.$in?.includes(remetente)
      )) return filhosDoParticipante;
      return filhos;
    },
  });

  t.after(() => {
    Usuario.findOne = originais.usuarioFindOne;
    Filho.find = originais.filhoFind;
    LidMapping.find = originais.lidFind;
  });

  const enviados = [];
  const membrosDoGrupo = participantes || [...new Set([PAI_A, PAI_B, remetente])];
  const sock = {
    async groupMetadata() {
      return { participants: membrosDoGrupo.map(id => ({ id })) };
    },
    async sendMessage(_jid, payload, options) {
      enviados.push({ payload, options });
      return {};
    },
  };
  const msg = {
    key: { remoteJid: GROUP, participant: remetente },
    message: { conversation: '!familia' },
  };

  await handleFamilia(sock, msg, GROUP);
  assert.equal(enviados.length, 1);
  return { texto: enviados[0].payload.text, mentions: enviados[0].payload.mentions || [] };
}

test('!familia mostra o casal actual e os filhos do núcleo', async t => {
  const parceiroA = {
    idWhatsApp: PAI_A,
    casadoCom: PAI_B,
    casadoTipo: 'casamento',
    casadoGrupo: GROUP,
  };
  const parceiroB = {
    idWhatsApp: PAI_B,
    casadoCom: PAI_A,
    casadoTipo: 'casamento',
    casadoGrupo: GROUP,
  };
  const filha = criarFilho();
  const { texto, mentions } = await executarFamilia(t, {
    usuarios: { [PAI_A]: parceiroA, [PAI_B]: parceiroB },
    filhos: [filha],
    filhosDoParticipante: [filha],
  });

  assert.match(texto, /SUA FAMÍLIA/u);
  assert.ok(texto.startsWith('┏━ '), 'o cabeçalho da família deve ser compacto');
  assert.match(texto, /^┏━ .*SUA FAMÍLIA.*━┓/u);
  assert.match(texto, /Casamento ativo/u);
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
    usuarios: { [PAI_A]: { idWhatsApp: PAI_A, casadoCom: null, casadoGrupo: null } },
    filhos: [filho],
    filhosDoParticipante: [filho],
  });

  assert.match(texto, /Responsáveis pelos filhos/u);
  assert.ok(texto.includes('@' + PAI_A.split('@')[0]));
  assert.ok(texto.includes('@' + PAI_B.split('@')[0]));
  assert.match(texto, /Theo/u);
});

test('!familia mostra os pais adotivos e os irmãos de uma pessoa adotada', async t => {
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
    adocoes: [registroAdocao],
    filhos: [registroAdocao, irmao],
  });

  assert.match(texto, /Família adotiva/u);
  assert.ok(texto.includes('@' + PAI_A.split('@')[0]));
  assert.ok(texto.includes('@' + PAI_B.split('@')[0]));
  assert.match(texto, /Caio/u);
  assert.ok(texto.includes('@' + adotado.split('@')[0]));
  assert.deepEqual(new Set(mentions), new Set([PAI_A, PAI_B, adotado]));
  assert.match(texto, /Luna/u);
});

test('!familia não marca a pessoa adotada quando ela não participa do grupo', async t => {
  const adotado = '5511999999993@s.whatsapp.net';
  const parceiroA = {
    idWhatsApp: PAI_A,
    casadoCom: PAI_B,
    casadoTipo: 'casamento',
    casadoGrupo: GROUP,
  };
  const parceiroB = {
    idWhatsApp: PAI_B,
    casadoCom: PAI_A,
    casadoTipo: 'casamento',
    casadoGrupo: GROUP,
  };
  const filhoAdotivo = criarFilho({
    nome: 'Caio',
    adotado: true,
    adotadoUsuarioId: adotado,
  });
  const { texto, mentions } = await executarFamilia(t, {
    usuarios: { [PAI_A]: parceiroA, [PAI_B]: parceiroB },
    filhos: [filhoAdotivo],
    filhosDoParticipante: [filhoAdotivo],
    participantes: [PAI_A, PAI_B],
  });

  assert.match(texto, /Caio/u);
  assert.ok(!texto.includes('@' + adotado.split('@')[0]));
  assert.deepEqual(new Set(mentions), new Set([PAI_A, PAI_B]));
});
