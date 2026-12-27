'use strict';

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const identity = require('../../../src/utils/identity');
const Usuario = require('../../../src/models/Usuario');
const CarteiraGrupo = require('../../../src/models/CarteiraGrupo');
const PetSpawn = require('../../../src/models/PetSpawn');
const { envolverSocketTico } = require('../../../src/handlers/diversao/tico-ui');
const { BANCO_CONFIG } = require('../../../src/config/banco');

const GROUP = '120363000000000099@g.us';
const TARGET_PN = '5511999999001@s.whatsapp.net';
const TARGET_LID = '100000000000001@lid';
const PARTNER_PN = '5511999999002@s.whatsapp.net';
const REQUESTER_PN = '5511999999003@s.whatsapp.net';
const RIVAL_PN = '5511999999004@s.whatsapp.net';

async function withPerfilRig(t, options, run) {
  const profilePath = require.resolve('../../../src/handlers/utilidade/perfil');
  const groupHandlerPath = require.resolve('../../../src/handlers/grupo');
  const previousProfileModule = require.cache[profilePath];
  const previousGroupModule = require.cache[groupHandlerPath];

  const originals = {
    resolveUsuarioInfo: identity.resolveUsuarioInfo,
    resolveIdentityAliases: identity.resolveIdentityAliases,
    resolveIdentityMappings: identity.resolveIdentityMappings,
    usuarioFind: Usuario.find,
    carteiraFind: CarteiraGrupo.find,
    petFindOne: PetSpawn.findOne,
  };

  const userData = options.userData || {
    idWhatsApp: TARGET_PN,
    displayName: 'Ana',
    nome: 'Ana',
    mostrarTelefonePublico: true,
    bio: 'Perfil de integração',
  };
  const userDocs = options.userDocs || [userData];
  const walletRows = options.walletRows || [];
  const messageRows = options.messageRows || [];
  const state = {
    usuarioQueries: [],
    carteiraQueries: [],
    petQueries: [],
    spawnAtivo: options.spawnAtivo === true,
    mensagensEnviadas: [],
  };

  identity.resolveUsuarioInfo = async alvoJid => ({
    jid: alvoJid?.endsWith('@lid') ? TARGET_LID : TARGET_PN,
    resolvedJid: TARGET_PN,
    pnJid: TARGET_PN,
    lidJid: TARGET_LID,
    number: '5511999999001',
    formattedNumber: '+55 11 99999-9001',
    nome: 'Ana',
    userData,
  });
  identity.resolveIdentityAliases = async () => [TARGET_PN, TARGET_LID];
  identity.resolveIdentityMappings = async () => [{
    pn: TARGET_PN,
    lid: TARGET_LID,
  }];

  Usuario.find = query => {
    state.usuarioQueries.push(query);
    return {
      select() { return this; },
      lean: async () => userDocs,
    };
  };

  CarteiraGrupo.find = query => {
    state.carteiraQueries.push(query);
    return {
      fields: '',
      select(fields) {
        this.fields = fields;
        return this;
      },
      sort() { return this; },
      lean: async function () {
        return this.fields.includes('banco') ? walletRows : messageRows;
      },
    };
  };

  PetSpawn.findOne = query => {
    state.petQueries.push(query);
    return {
      select(fields) {
        assert.equal(fields, 'spawnAtivo');
        return this;
      },
      lean: async () => ({ spawnAtivo: state.spawnAtivo }),
    };
  };

  delete require.cache[profilePath];
  const fakeGroupModule = new Module(groupHandlerPath);
  fakeGroupModule.filename = groupHandlerPath;
  fakeGroupModule.loaded = true;
  fakeGroupModule.exports = { isAdmin: async () => true };
  require.cache[groupHandlerPath] = fakeGroupModule;

  const perfil = require('../../../src/handlers/utilidade/perfil');
  const sock = envolverSocketTico({
    async sendMessage(jid, payload, sendOptions) {
      state.mensagensEnviadas.push({ jid, payload, sendOptions });
      return {};
    },
    async groupMetadata() {
      return { subject: 'Grupo de integração', participants: [] };
    },
  });

  t.after(() => {
    identity.resolveUsuarioInfo = originals.resolveUsuarioInfo;
    identity.resolveIdentityAliases = originals.resolveIdentityAliases;
    identity.resolveIdentityMappings = originals.resolveIdentityMappings;
    Usuario.find = originals.usuarioFind;
    CarteiraGrupo.find = originals.carteiraFind;
    PetSpawn.findOne = originals.petFindOne;

    if (previousProfileModule) require.cache[profilePath] = previousProfileModule;
    else delete require.cache[profilePath];

    if (previousGroupModule) require.cache[groupHandlerPath] = previousGroupModule;
    else delete require.cache[groupHandlerPath];
  });

  await run({ perfil, sock, state, userData });
}

function getTexto(enviada) {
  return (enviada?.payload?.caption || enviada?.payload?.text || '')
    .replace(/\r?\n┋  /gu, ' ');
}

function makeGroupMessage(targetJid = TARGET_LID) {
  const msg = {
    key: {
      remoteJid: GROUP,
      participant: REQUESTER_PN,
      fromMe: false,
      id: 'perfil-integracao-grupo',
    },
    message: { extendedTextMessage: { text: '!perfil' } },
  };
  const content = {
    extendedTextMessage: {
      contextInfo: { mentionedJid: [targetJid] },
    },
  };
  return { msg, content };
}

function makeRelacionamento() {
  return new Map([[
    GROUP + '|' + TARGET_PN,
    {
      jidA: TARGET_PN,
      jidB: PARTNER_PN,
      nomeA: 'Ana',
      nomeB: 'Maria Silva',
      tipo: 'namoro',
    },
  ]]);
}

test('handlePerfil integra carteira, banco, atividade, ranking PN/LID e parceiro sem o mencionar', async t => {
  const inicioBanco = new Date(Date.now() - (BANCO_CONFIG.PRAZO_MS * 2));
  const walletRows = [
    {
      idWhatsApp: TARGET_PN,
      gold: 250,
      xp: 180,
      banco: { amount: 60, interest: 8, startDate: inicioBanco },
      pet: null,
    },
    {
      idWhatsApp: TARGET_LID,
      gold: 200,
      xp: 150,
      banco: { amount: 0 },
      pet: null,
    },
  ];
  const messageRows = [
    { idWhatsApp: TARGET_PN, idGrupo: GROUP, mensagens: 10 },
    { idWhatsApp: TARGET_LID, idGrupo: GROUP, mensagens: 8 },
  ];
  const userDocs = [
    { idWhatsApp: TARGET_PN, mostrarTelefonePublico: true, gold: 900, xp: 9000, mensagens: 100 },
    { idWhatsApp: TARGET_LID, mostrarTelefonePublico: true, gold: 800, xp: 8000, mensagens: 90 },
  ];

  await withPerfilRig(t, { walletRows, messageRows, userDocs }, async ({ perfil, sock, state }) => {
    const { msg, content } = makeGroupMessage();
    const groupMsgCount = new Map([
      [GROUP + '|' + TARGET_PN, 8],
      [GROUP + '|' + TARGET_LID, 3],
      [GROUP + '|' + RIVAL_PN, 20],
    ]);
    const groupCmdCount = new Map([
      [GROUP + '|' + TARGET_PN, 2],
      [GROUP + '|' + TARGET_LID, 1],
    ]);
    const groupStickerCount = new Map([[GROUP + '|' + TARGET_PN, 1]]);

    await perfil.handlePerfil(
      sock, msg, content, GROUP,
      new Map([[PARTNER_PN, 'Maria Silva']]),
      new Map(), new Map(), new Map(),
      makeRelacionamento(),
      groupMsgCount, groupCmdCount, groupStickerCount,
    );

    assert.equal(state.mensagensEnviadas.length, 1);
    const enviada = state.mensagensEnviadas[0];
    const texto = getTexto(enviada);

    assert.match(texto, /\*Grupo:\* Grupo de integração/u);
    assert.match(texto, /Mensagens: \*11\*\s*· #2 no grupo/u);
    assert.match(texto, /Comandos: \*3\*/u);
    assert.match(texto, /Figurinhas: \*1\*/u);
    assert.match(texto, /Total: \*15\*/u);
    assert.match(texto, /Carteira:.*250/u);
    assert.match(texto, /Pronto para resgatar/u);
    assert.match(texto, /XP: 180/u);
    assert.match(texto, /Namorando com \*Maria Silva\*/u);
    assert.doesNotMatch(texto, /@5511999999002/u);
    assert.doesNotMatch(texto, /Calmo|Participativo|Hiperativo|Ativo/u);
    assert.doesNotMatch(texto, /Missões/u);
    assert.doesNotMatch(texto, /PET ATIVO|Sem pet/u);

    assert.deepEqual(enviada.payload.mentions, [TARGET_PN]);
    assert.ok(!enviada.payload.mentions.includes(PARTNER_PN));
    assert.equal(state.carteiraQueries.length, 2);
    assert.ok(state.usuarioQueries[0].idWhatsApp.$in.includes(TARGET_PN));
    assert.ok(state.usuarioQueries[0].idWhatsApp.$in.includes(TARGET_LID));
    assert.equal(state.petQueries.length, 1);
    assert.equal(state.petQueries[0].idGrupo, GROUP);
  });
});

test('handlePerfil privado usa estatísticas globais, não consulta carteira nem spawn de grupo', async t => {
  const userDocs = [
    { idWhatsApp: TARGET_PN, mostrarTelefonePublico: true, gold: 80, xp: 1000, mensagens: 5 },
    { idWhatsApp: TARGET_LID, mostrarTelefonePublico: true, gold: 150, xp: 1800, mensagens: 5 },
  ];

  await withPerfilRig(t, { userDocs }, async ({ perfil, sock, state }) => {
    const msg = {
      key: {
        remoteJid: TARGET_PN,
        fromMe: false,
        id: 'perfil-integracao-privado',
      },
      message: { conversation: '!perfil' },
    };

    await perfil.handlePerfil(
      sock, msg, { conversation: '!perfil' }, TARGET_PN,
      {}, new Map([
        [TARGET_PN, { count: 4 }],
        [TARGET_LID, { count: 6 }],
      ]),
      new Map([[TARGET_PN, 2], [TARGET_LID, 3]]),
      new Map([[TARGET_PN, 1], [TARGET_LID, 1]]),
      new Map(), new Map(), new Map(), new Map(),
    );

    const texto = getTexto(state.mensagensEnviadas[0]);
    assert.match(texto, /Mensagens: \*10\*/u);
    assert.match(texto, /Comandos: \*5\*/u);
    assert.match(texto, /Figurinhas: \*2\*/u);
    assert.match(texto, /Total: \*17\*/u);
    assert.match(texto, /Carteira:.*150/u);
    assert.match(texto, /XP: 1\.800/u);
    assert.match(texto, /Banco: Disponível apenas em grupos/u);
    assert.match(texto, /\+55 11 99999-9001/u);
    assert.doesNotMatch(texto, /PET ATIVO|Sem pet/u);

    assert.equal(state.carteiraQueries.length, 0);
    assert.equal(state.petQueries.length, 0);
    assert.ok(state.usuarioQueries[0].idWhatsApp.$in.includes(TARGET_PN));
    assert.ok(state.usuarioQueries[0].idWhatsApp.$in.includes(TARGET_LID));
  });
});

test('handlePerfil respeita privacidade do telefone e só exibe Sem pet com spawn activo', async t => {
  const userData = {
    idWhatsApp: TARGET_PN,
    displayName: 'Ana',
    mostrarTelefonePublico: false,
    bio: '',
  };
  const userDocs = [
    { idWhatsApp: TARGET_PN, mostrarTelefonePublico: false, gold: 0, xp: 0, mensagens: 0 },
    { idWhatsApp: TARGET_LID, mostrarTelefonePublico: false, gold: 0, xp: 0, mensagens: 0 },
  ];

  await withPerfilRig(t, { userData, userDocs, spawnAtivo: false }, async ({ perfil, sock, state }) => {
    const { msg, content } = makeGroupMessage();
    const contacts = new Map([[PARTNER_PN, 'Maria Silva']]);
    const relacionamento = makeRelacionamento();

    await perfil.handlePerfil(
      sock, msg, content, GROUP, contacts,
      new Map(), new Map(), new Map(),
      relacionamento, new Map(), new Map(), new Map(),
    );

    const textoOff = getTexto(state.mensagensEnviadas[0]);
    assert.match(textoOff, /Oculto por privacidade/u);
    assert.doesNotMatch(textoOff, /@5511999999001/u);
    assert.doesNotMatch(textoOff, /PET ATIVO|Sem pet/u);
    assert.deepEqual(state.mensagensEnviadas[0].payload.mentions, []);
    assert.match(textoOff, /Namorando com \*Maria Silva\*/u);
    assert.doesNotMatch(textoOff, /@5511999999002/u);

    state.spawnAtivo = true;
    const segundaMensagem = makeGroupMessage();
    await perfil.handlePerfil(
      sock, segundaMensagem.msg, segundaMensagem.content, GROUP, contacts,
      new Map(), new Map(), new Map(),
      relacionamento, new Map(), new Map(), new Map(),
    );

    const textoOn = getTexto(state.mensagensEnviadas[1]);
    assert.match(textoOn, /PET ATIVO/u);
    assert.match(textoOn, /Sem pet/u);
    assert.match(textoOn, /Oculto por privacidade/u);
    assert.deepEqual(state.mensagensEnviadas[1].payload.mentions, []);
    assert.equal(state.petQueries.length, 2);
  });
});
