'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const stringWidth = require('string-width');
const router = require('../../router');
const GrupoConfig = require('../../models/GrupoConfig');
const grupoHandler = require('../grupo');
const utilidadeHandler = require('./index');
const menuHandler = require('../menus');
const pppHandler = require('../diversao/ppp');

const GROUP = '120363000000000000@g.us';
const SENDER = '5511999999999@s.whatsapp.net';

let filaDeTestes = Promise.resolve();
function serialTest(nome, executar) {
  const anterior = filaDeTestes;
  let liberar;
  filaDeTestes = new Promise(resolve => { liberar = resolve; });
  test(nome, async () => {
    await anterior;
    try {
      await executar();
    } finally {
      liberar();
    }
  });
}

function assertCabecalhoModoCompacto(texto, titulo) {
  const linhas = texto.split(/\r?\n/u);
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  const margemMinima = 1;
  const molduraBase = `┏${'┉'.repeat(margemMinima)}${ornamento}${'┉'.repeat(margemMinima)}┓`;
  const extensao = titulo.includes('🎛️ MODO MENU')
    ? 0
    : Math.ceil(Math.max(0, stringWidth(titulo) - stringWidth(molduraBase)) / 2);
  const margem = '┉'.repeat(margemMinima + extensao);
  const superior = `┏${margem}${ornamento}${margem}┓`;
  const inferior = `┗${margem}${ornamento}${margem}┛`;
  assert.equal(linhas[0], superior);
  assert.equal(linhas[1], titulo);
  assert.equal(linhas[2], inferior);
  if (!titulo.includes('🎛️ MODO MENU')) {
    assert.ok(stringWidth(superior) >= stringWidth(titulo));
  }
  assert.equal(stringWidth(superior), stringWidth(inferior));
  assert.equal(stringWidth(superior), stringWidth(linhas.at(-1)));
}

function createMessage(command, id) {
  return {
    key: { remoteJid: GROUP, participant: SENDER, fromMe: false, id },
    message: { conversation: command },
    pushName: 'Administrador',
  };
}

function createPrivateMessage(command, id) {
  return {
    key: { remoteJid: SENDER, fromMe: false, id },
    message: { conversation: command },
    pushName: 'Usuário',
  };
}

serialTest('comandos de modo persistem a escolha e /modomenu apresenta a configuração do grupo', async () => {
  const originals = {
    findOne: GrupoConfig.findOne,
    updateOne: GrupoConfig.updateOne,
    isAdmin: grupoHandler.isAdmin,
  };
  let savedMode = 'tradicional';
  const replies = [];
  const sock = {
    async sendMessage(jid, payload) {
      replies.push({ jid, payload });
      return {};
    },
  };

  GrupoConfig.findOne = () => ({
    lean: async () => ({
      idGrupo: GROUP,
      modoInterface: savedMode,
      botAtivo: true,
      slowModeAtivo: false,
      antiFloodAtivo: false,
      xpAtivo: false,
      antiLink: false,
    }),
  });
  GrupoConfig.updateOne = async (_filter, update) => {
    savedMode = update.$set.modoInterface;
    return { acknowledged: true };
  };
  grupoHandler.isAdmin = async () => true;
  router.invalidateGrupoConfigCache(GROUP);

  try {
    await router.handleMessage(sock, createMessage('/modointerativo', 'mode-interactive-1'));
    assert.equal(savedMode, 'interativo');
    assert.match(replies.at(-1).payload.text, /MODO INTERATIVO ATIVADO/);
    assertCabecalhoModoCompacto(replies.at(-1).payload.text, '┋✦ ✅ MODO INTERATIVO ATIVADO ✦');

    await router.handleMessage(sock, createMessage('/modomenu', 'mode-status-1'));
    assert.match(replies.at(-1).payload.text, /Modo atual: \*INTERATIVO\*/);
    assertCabecalhoModoCompacto(replies.at(-1).payload.text, '┋✦ 🎛️ MODO MENU ✦');

    await router.handleMessage(sock, createMessage('/modotradicional', 'mode-traditional-1'));
    assert.equal(savedMode, 'tradicional');
    assert.match(replies.at(-1).payload.text, /TRADICIONAL ATIVADO/);
    assertCabecalhoModoCompacto(replies.at(-1).payload.text, '┋✦ ✅ TRADICIONAL ATIVADO ✦');

    await router.handleMessage(sock, createMessage('/modomenu', 'mode-status-2'));
    assert.match(replies.at(-1).payload.text, /Modo atual: \*TRADICIONAL\*/);
    assertCabecalhoModoCompacto(replies.at(-1).payload.text, '┋✦ 🎛️ MODO MENU ✦');
  } finally {
    GrupoConfig.findOne = originals.findOne;
    GrupoConfig.updateOne = originals.updateOne;
    grupoHandler.isAdmin = originals.isAdmin;
    router.invalidateGrupoConfigCache(GROUP);
  }
});

serialTest('somente administradores podem alterar o modo de interface', async () => {
  const originals = {
    findOne: GrupoConfig.findOne,
    updateOne: GrupoConfig.updateOne,
    isAdmin: grupoHandler.isAdmin,
  };
  let updates = 0;
  const replies = [];
  const sock = {
    async sendMessage(jid, payload) {
      replies.push({ jid, payload });
      return {};
    },
  };

  GrupoConfig.findOne = () => ({
    lean: async () => ({ idGrupo: GROUP, modoInterface: 'tradicional', botAtivo: true }),
  });
  GrupoConfig.updateOne = async () => {
    updates += 1;
    return { acknowledged: true };
  };
  grupoHandler.isAdmin = async () => false;
  router.invalidateGrupoConfigCache(GROUP);

  try {
    await router.handleMessage(sock, createMessage('/modointerativo', 'mode-non-admin-1'));
    assert.equal(updates, 0);
    assert.match(replies.at(-1).payload.text, /Apenas administradores/);
  } finally {
    GrupoConfig.findOne = originals.findOne;
    GrupoConfig.updateOne = originals.updateOne;
    grupoHandler.isAdmin = originals.isAdmin;
    router.invalidateGrupoConfigCache(GROUP);
  }
});

serialTest('/menu recebe o modo de interface persistido para cada grupo', async () => {
  const originals = {
    findOne: GrupoConfig.findOne,
    handleMenu: utilidadeHandler.handleMenu,
  };
  let savedMode = 'interativo';
  let receivedOptions = null;
  const sock = { async sendMessage() { return {}; } };

  GrupoConfig.findOne = () => ({
    lean: async () => ({
      idGrupo: GROUP,
      modoInterface: savedMode,
      botAtivo: true,
      slowModeAtivo: false,
      antiFloodAtivo: false,
      xpAtivo: false,
      antiLink: false,
    }),
  });
  utilidadeHandler.handleMenu = async (...args) => {
    receivedOptions = args[6];
  };
  router.invalidateGrupoConfigCache(GROUP);

  try {
    await router.handleMessage(sock, createMessage('/menu', 'mode-menu-interactive'));
    assert.equal(receivedOptions?.modoInterface, 'interativo');

    savedMode = 'tradicional';
    router.invalidateGrupoConfigCache(GROUP);
    await router.handleMessage(sock, createMessage('/menu', 'mode-menu-traditional'));
    assert.equal(receivedOptions?.modoInterface, 'tradicional');
  } finally {
    GrupoConfig.findOne = originals.findOne;
    utilidadeHandler.handleMenu = originals.handleMenu;
    router.invalidateGrupoConfigCache(GROUP);
  }
});

serialTest('/play recebe o modo configurado para o grupo, mantendo os demais comandos fora deste teste', async () => {
  const originals = {
    findOne: GrupoConfig.findOne,
    isAdmin: grupoHandler.isAdmin,
    handleSom: utilidadeHandler.handleSom,
  };
  let savedMode = 'interativo';
  let receivedOptions = null;
  const sock = { async sendMessage() { return {}; } };
  GrupoConfig.findOne = () => ({
    lean: async () => ({
      idGrupo: GROUP, modoInterface: savedMode, botAtivo: true,
      slowModeAtivo: false, antiFloodAtivo: false, xpAtivo: false, antiLink: false,
    }),
  });
  grupoHandler.isAdmin = async () => true;
  utilidadeHandler.handleSom = async (...args) => { receivedOptions = args[6]; };
  router.invalidateGrupoConfigCache(GROUP);
  try {
    await router.handleMessage(sock, createMessage('/play Daft Punk - Get Lucky', 'mode-play-interactive'));
    assert.equal(receivedOptions?.modoInterface, 'interativo');
    await router.handleMessage(sock, createMessage('/som Daft Punk - Get Lucky', 'mode-som-remains-traditional'));
    assert.equal(receivedOptions?.modoInterface, 'tradicional');
    savedMode = 'tradicional';
    router.invalidateGrupoConfigCache(GROUP);
    await router.handleMessage(sock, createMessage('/play Daft Punk - Get Lucky', 'mode-play-traditional'));
    assert.equal(receivedOptions?.modoInterface, 'tradicional');
  } finally {
    GrupoConfig.findOne = originals.findOne;
    grupoHandler.isAdmin = originals.isAdmin;
    utilidadeHandler.handleSom = originals.handleSom;
    router.invalidateGrupoConfigCache(GROUP);
  }
});

serialTest('resposta do botão Native Flow encaminha o pedido ao handler de /playmp4', async () => {
  const originals = {
    findOne: GrupoConfig.findOne,
    handlePlayMp4: utilidadeHandler.handlePlayMp4,
  };
  let received = null;

  GrupoConfig.findOne = () => ({
    lean: async () => ({
      idGrupo: GROUP,
      modoInterface: 'interativo',
      botAtivo: true,
      slowModeAtivo: false,
      antiFloodAtivo: false,
      xpAtivo: false,
      antiLink: false,
    }),
  });
  utilidadeHandler.handlePlayMp4 = async (...args) => {
    received = { jid: args[2], msg: args[1] };
  };
  router.invalidateGrupoConfigCache(GROUP);

  const msg = {
    key: {
      remoteJid: GROUP,
      participant: SENDER,
      fromMe: false,
      id: 'native-flow-play-mp4-reply',
    },
    message: {
      interactiveResponseMessage: {
        body: { text: 'Receber vídeo MP4' },
        nativeFlowResponseMessage: {
          name: 'quick_reply',
          paramsJson: JSON.stringify({ display_text: 'Receber vídeo MP4', id: 'tico:play:mp4' }),
        },
      },
    },
    pushName: 'Administrador',
  };

  try {
    await router.handleMessage({ async sendMessage() { return {}; } }, msg);
    assert.equal(received?.jid, GROUP);
    assert.equal(received?.msg, msg);
  } finally {
    GrupoConfig.findOne = originals.findOne;
    utilidadeHandler.handlePlayMp4 = originals.handlePlayMp4;
    router.invalidateGrupoConfigCache(GROUP);
  }
});

serialTest('/menuppp recebe a opção de modo do grupo sem alterar a navegação tradicional', async () => {
  const originals = {
    findOne: GrupoConfig.findOne,
    handleMenuPPP: menuHandler.handleMenuPPP,
  };
  let received = null;
  const sock = { async sendMessage() { return {}; } };
  GrupoConfig.findOne = () => ({
    lean: async () => ({
      idGrupo: GROUP,
      modoInterface: 'interativo',
      botAtivo: true,
      slowModeAtivo: false,
      antiFloodAtivo: false,
      xpAtivo: false,
      antiLink: false,
    }),
  });
  menuHandler.handleMenuPPP = async (...args) => { received = args[5]; };
  router.invalidateGrupoConfigCache(GROUP);

  try {
    await router.handleMessage(sock, createMessage('/menuppp', 'mode-menuppp-interactive'));
    assert.equal(received?.modoInterface, 'interativo');
  } finally {
    GrupoConfig.findOne = originals.findOne;
    menuHandler.handleMenuPPP = originals.handleMenuPPP;
    router.invalidateGrupoConfigCache(GROUP);
  }
});

serialTest('resposta Native Flow PEGO chega ao router como comando PPP com o código do perfil', async () => {
  const originals = {
    findOne: GrupoConfig.findOne,
    handleCommand: pppHandler.handleCommand,
  };
  let received = null;
  const sock = { async sendMessage() { return {}; } };
  GrupoConfig.findOne = () => ({
    lean: async () => ({
      idGrupo: GROUP,
      modoInterface: 'interativo',
      botAtivo: true,
      slowModeAtivo: false,
      antiFloodAtivo: false,
      xpAtivo: false,
      antiLink: false,
    }),
  });
  pppHandler.handleCommand = async (...args) => {
    received = { caption: args[6], options: args[9] };
    return true;
  };
  router.invalidateGrupoConfigCache(GROUP);

  const msg = {
    key: {
      remoteJid: GROUP,
      participant: SENDER,
      fromMe: false,
      id: 'native-flow-ppp-pego-reply',
    },
    message: {
      interactiveResponseMessage: {
        nativeFlowResponseMessage: {
          name: 'quick_reply',
          paramsJson: JSON.stringify({
            display_text: 'PEGO',
            id: 'tico:ppp:pego:A1B2C3D4',
          }),
        },
      },
    },
    pushName: 'Administrador',
  };

  try {
    await router.handleMessage(sock, msg);
    assert.equal(received?.caption, '/pego A1B2C3D4');
    assert.equal(received?.options?.modoInterface, 'interativo');
  } finally {
    GrupoConfig.findOne = originals.findOne;
    pppHandler.handleCommand = originals.handleCommand;
    router.invalidateGrupoConfigCache(GROUP);
  }
});


serialTest('conversas privadas recebem modo interativo no menu por padrão', async () => {
  const original = utilidadeHandler.handleMenu;
  let receivedOptions = null;
  utilidadeHandler.handleMenu = async (...args) => {
    receivedOptions = args[6];
  };

  try {
    await router.handleMessage(
      { async sendMessage() { return {}; } },
      createPrivateMessage('/menu', 'private-mode-menu')
    );
    assert.equal(receivedOptions?.modoInterface, 'interativo');
  } finally {
    utilidadeHandler.handleMenu = original;
  }
});

serialTest('conversas privadas recebem modo interativo no /play por padrão', async () => {
  const original = utilidadeHandler.handleSom;
  let receivedOptions = null;
  utilidadeHandler.handleSom = async (...args) => {
    receivedOptions = args[6];
  };

  try {
    await router.handleMessage(
      { async sendMessage() { return {}; } },
      createPrivateMessage('/play Daft Punk - Get Lucky', 'private-mode-play')
    );
    assert.equal(receivedOptions?.modoInterface, 'interativo');
  } finally {
    utilidadeHandler.handleSom = original;
  }
});
