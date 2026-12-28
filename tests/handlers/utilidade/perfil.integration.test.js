'use strict';

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');

const identity = require('../../../src/utils/identity');
const Usuario = require('../../../src/models/Usuario');
const CarteiraGrupo = require('../../../src/models/CarteiraGrupo');
const PetSpawn = require('../../../src/models/PetSpawn');
const GrupoConfig = require('../../../src/models/GrupoConfig');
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
  const previousProfileModule = require.cache[profilePath];

  const originals = {
    resolveUsuarioInfo: identity.resolveUsuarioInfo,
    resolveIdentityAliases: identity.resolveIdentityAliases,
    resolveIdentityMappings: identity.resolveIdentityMappings,
    usuarioFind: Usuario.find,
    carteiraFind: CarteiraGrupo.find,
    petFindOne: PetSpawn.findOne,
    grupoFindOne: GrupoConfig.findOne,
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
    configQueries: [],
    metadataQueries: [],
    configGrupo: Object.hasOwn(options, 'configGrupo') ? options.configGrupo : { xpAtivo: false, moderadores: [] },
    participantes: options.participantes || [],
    erroMetadata: false,
    erroConfig: false,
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

  GrupoConfig.findOne = query => {
    state.configQueries.push(query);
    return {
      select(fields) {
        assert.equal(fields, 'xpAtivo moderadores');
        return this;
      },
      lean: async () => {
        if (state.erroConfig) throw new Error('configuração indisponível');
        return state.configGrupo;
      },
    };
  };

  delete require.cache[profilePath];

  const perfil = require('../../../src/handlers/utilidade/perfil');
  const sock = envolverSocketTico({
    async sendMessage(jid, payload, sendOptions) {
      state.mensagensEnviadas.push({ jid, payload, sendOptions });
      return {};
    },
    async groupMetadata(jid) {
      state.metadataQueries.push(jid);
      if (state.erroMetadata) throw new Error('metadata indisponível');
      return { id: jid, subject: 'Grupo de integração', participants: state.participantes };
    },
  });

  t.after(() => {
    identity.resolveUsuarioInfo = originals.resolveUsuarioInfo;
    identity.resolveIdentityAliases = originals.resolveIdentityAliases;
    identity.resolveIdentityMappings = originals.resolveIdentityMappings;
    Usuario.find = originals.usuarioFind;
    CarteiraGrupo.find = originals.carteiraFind;
    PetSpawn.findOne = originals.petFindOne;
    GrupoConfig.findOne = originals.grupoFindOne;

    if (previousProfileModule) require.cache[profilePath] = previousProfileModule;
    else delete require.cache[profilePath];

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

  await withPerfilRig(t, { walletRows, messageRows, userDocs, configGrupo: { xpAtivo: true, moderadores: [] } }, async ({ perfil, sock, state }) => {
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
    assert.doesNotMatch(texto, /PROGRESSO|Level:|XP:/u);
    assert.match(texto, /Banco: Disponível apenas em grupos/u);
    assert.match(texto, /\+55 11 99999-9001/u);
    assert.doesNotMatch(texto, /PET ATIVO|Sem pet/u);

    assert.equal(state.carteiraQueries.length, 0);
    assert.equal(state.petQueries.length, 0);
    assert.equal(state.configQueries.length, 0);
    assert.equal(state.metadataQueries.length, 0);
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
    assert.doesNotMatch(textoOff, /ECONOMIA|Carteira:|Banco:|PROGRESSO|Level:|XP:/u);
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


async function consultarPerfil(rig, { alvo = TARGET_LID, solicitante = REQUESTER_PN, proprio = false } = {}) {
  const { perfil, sock, state } = rig;
  const { msg, content } = makeGroupMessage(alvo);
  msg.key.participant = solicitante;
  if (proprio) content.extendedTextMessage.contextInfo.mentionedJid = [];
  await perfil.handlePerfil(
    sock, msg, content, GROUP, new Map(),
    new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map(),
  );
  return getTexto(state.mensagensEnviadas.at(-1));
}

test('Economia aparece com dinheiro somente no banco, mesmo sem saldo na carteira e com level desligado', async t => {
  const walletRows = [
    { idWhatsApp: TARGET_PN, gold: 0, xp: 1500, banco: { amount: 0 } },
    { idWhatsApp: TARGET_LID, gold: 0, xp: 1500, banco: { amount: 60, interest: 8, startDate: new Date() } },
  ];
  await withPerfilRig(t, { walletRows, configGrupo: { xpAtivo: false, moderadores: [] } }, async rig => {
    const texto = await consultarPerfil(rig);
    assert.match(texto, /ECONOMIA/u);
    assert.match(texto, /Carteira:.*0 prata/u);
    assert.match(texto, /Banco:.*60 prata investido/u);
    assert.doesNotMatch(texto, /PROGRESSO|Level:|XP:/u);
  });
});

test('Economia aparece com carteira positiva; progresso acompanha o level atual do grupo sem inventar XP global', async t => {
  const walletRows = [{ idWhatsApp: TARGET_PN, gold: 125, xp: 180, banco: { amount: 0 } }];
  const userDocs = [{ idWhatsApp: TARGET_PN, gold: 900, xp: 9000, mensagens: 5 }];
  await withPerfilRig(t, { walletRows, userDocs, configGrupo: { xpAtivo: true, moderadores: [] } }, async rig => {
    let texto = await consultarPerfil(rig);
    assert.match(texto, /ECONOMIA/u);
    assert.match(texto, /Carteira:.*125 prata/u);
    assert.match(texto, /Sem investimento ativo/u);
    assert.match(texto, /PROGRESSO/u);
    assert.match(texto, /Level:/u);
    assert.match(texto, /XP: 180/u);
    assert.doesNotMatch(texto, /9\.000/);

    // Desativar o sistema não apaga o XP armazenado, mas o perfil deixa de exibi-lo.
    rig.state.configGrupo = { xpAtivo: false, moderadores: [] };
    texto = await consultarPerfil(rig);
    assert.match(texto, /ECONOMIA/u);
    assert.doesNotMatch(texto, /PROGRESSO|Level:|XP:/u);

    // Falha ou ausência de configuração não dão acesso ao progresso por padrão.
    rig.state.configGrupo = null;
    texto = await consultarPerfil(rig);
    assert.doesNotMatch(texto, /PROGRESSO|Level:|XP:/u);
    assert.deepEqual(rig.state.configQueries, [{ idGrupo: GROUP }, { idGrupo: GROUP }, { idGrupo: GROUP }]);
  });
});

test('Economia é omitida quando o alvo não tem saldo nem investimento no grupo ou conta privada', async t => {
  const walletRows = [{ idWhatsApp: TARGET_PN, gold: 0, xp: 0, banco: { amount: 0, depositedToday: 200 } }];
  const userDocs = [{ idWhatsApp: TARGET_PN, gold: 999, xp: 9000, mensagens: 5 }];
  await withPerfilRig(t, { walletRows, userDocs }, async rig => {
    const textoGrupo = await consultarPerfil(rig);
    // O saldo global e depósitos históricos não são saldo disponível neste grupo.
    assert.doesNotMatch(textoGrupo, /ECONOMIA|Carteira:|Banco:/u);
    assert.doesNotMatch(textoGrupo, /PROGRESSO|Level:|XP:/u);
  });
});

test('perfil privado sem saldo não exibe economia ou progresso global', async t => {
  await withPerfilRig(t, { userDocs: [{ idWhatsApp: TARGET_PN, gold: 0, xp: 1000 }] }, async rig => {
    const msg = { key: { remoteJid: TARGET_PN, id: 'perfil-privado-zero' }, message: { conversation: '!perfil' } };
    await rig.perfil.handlePerfil(
      rig.sock, msg, { conversation: '!perfil' }, TARGET_PN, {},
      new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map(),
    );
    const textoPrivado = getTexto(rig.state.mensagensEnviadas.at(-1));
    assert.doesNotMatch(textoPrivado, /ECONOMIA|Carteira:|Banco:|PROGRESSO|Level:|XP:|Moderador do Tico:/u);
    assert.equal(rig.state.configQueries.length, 0);
  });
});

test('cargo de moderador segue o alvo confirmado PN/LID no grupo, tanto em perfil próprio quanto alheio', async t => {
  const participantes = [
    { id: TARGET_LID, phoneNumber: TARGET_PN },
    { id: REQUESTER_PN, admin: 'admin' },
  ];
  const configGrupo = { xpAtivo: true, moderadores: [TARGET_PN] };
  await withPerfilRig(t, { configGrupo, participantes }, async rig => {
    let texto = await consultarPerfil(rig, { alvo: TARGET_LID, solicitante: REQUESTER_PN });
    assert.match(texto, /\*Moderador do Tico:\* ✅ Sim/u);
    assert.match(texto, /\*Admin:\* ❌ Não/u);
    assert.match(texto, /Level:/u);

    texto = await consultarPerfil(rig, { solicitante: TARGET_PN, proprio: true });
    assert.match(texto, /\*Moderador do Tico:\* ✅ Sim/u);

    // O cargo é do alvo, não do administrador que está consultando.
    rig.state.configGrupo = { xpAtivo: false, moderadores: [REQUESTER_PN] };
    texto = await consultarPerfil(rig, { alvo: TARGET_LID, solicitante: REQUESTER_PN });
    assert.doesNotMatch(texto, /Moderador do Tico:/u);
    assert.match(texto, /\*Admin:\* ❌ Não/u);

    // Um participante confirmado como administrador real do grupo continua com o cargo.
    rig.state.participantes = [{ id: TARGET_LID, phoneNumber: TARGET_PN, admin: 'admin' }, { id: REQUESTER_PN }];
    texto = await consultarPerfil(rig);
    assert.match(texto, /\*Admin:\* ✅ Sim/u);
    assert.deepEqual(rig.state.metadataQueries, [GROUP, GROUP, GROUP, GROUP]);
  });
});

test('cargo de moderador não é concedido por identidade ambígua, ausência no grupo ou leitura indisponível', async t => {
  const participantes = [
    { id: TARGET_LID, phoneNumber: TARGET_PN },
    { id: '100000000000002@lid', phoneNumber: TARGET_PN },
    { id: REQUESTER_PN, admin: 'admin' },
  ];
  await withPerfilRig(t, { configGrupo: { moderadores: [TARGET_PN], xpAtivo: true }, participantes }, async rig => {
    let texto = await consultarPerfil(rig, { alvo: TARGET_LID });
    assert.doesNotMatch(texto, /Moderador do Tico:/u);

    // Um LID único e armazenado corresponde ao alvo, sem herdar o PN duplicado.
    rig.state.configGrupo = { moderadores: [TARGET_LID], xpAtivo: false };
    texto = await consultarPerfil(rig, { alvo: TARGET_LID });
    assert.match(texto, /\*Moderador do Tico:\* ✅ Sim/u);

    // O PN alvo duplicado não pode ser autorizado por um LID de outro participante.
    texto = await consultarPerfil(rig, { alvo: TARGET_PN });
    assert.doesNotMatch(texto, /Moderador do Tico:/u);

    rig.state.participantes = [{ id: REQUESTER_PN, admin: 'admin' }];
    texto = await consultarPerfil(rig, { alvo: TARGET_LID });
    assert.doesNotMatch(texto, /Moderador do Tico:/u);

    rig.state.participantes = participantes;
    rig.state.erroMetadata = true;
    texto = await consultarPerfil(rig, { alvo: TARGET_LID });
    assert.doesNotMatch(texto, /Moderador do Tico:/u);

    rig.state.erroMetadata = false;
    rig.state.erroConfig = true;
    texto = await consultarPerfil(rig, { alvo: TARGET_LID });
    assert.doesNotMatch(texto, /Moderador do Tico:|PROGRESSO|Level:|XP:/u);
  });
});
