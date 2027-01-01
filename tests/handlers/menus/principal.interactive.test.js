'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const interactive = require('../../../src/handlers/utilidade/play-interactive');
const { extractInteractiveCommand } = require('../../../src/services/tico-messages/interactive-commands');
const originals = {
  sendNativeFlowMenu: interactive.sendNativeFlowMenu,
  sendNativeFlowList: interactive.sendNativeFlowList,
};

const chamadas = [];
interactive.sendNativeFlowMenu = async (sock, jid, options) => {
  chamadas.push({ tipo: 'menu', sock, jid, options });
  return true;
};
interactive.sendNativeFlowList = async (sock, jid, options) => {
  chamadas.push({ tipo: 'lista', sock, jid, options });
  return true;
};

delete require.cache[require.resolve('../../../src/handlers/menus/principal')];
const principal = require('../../../src/handlers/menus/principal');

const GROUP = '120363000000000000@g.us';
const msg = { key: { remoteJid: GROUP } };
const sock = { user: { id: '5511999999999@s.whatsapp.net' } };
const getPrefix = () => '/';

test('modo interativo envia o cartão principal com Tico_Perfil_Reveillon_2027.jpg e dados dinâmicos', async () => {
  chamadas.length = 0;

  await principal.handleMenu(
    sock, msg, GROUP, '/menu', getPrefix, 'Administrador',
    { modoInterface: 'interativo' }
  );

  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].tipo, 'menu');
  const options = chamadas[0].options;
  assert.equal(options.subtitle, 'Assistente para grupos e comunidades');
  assert.equal(options.title, '🔥 TICO BOT 🔥');
  assert.ok(Buffer.isBuffer(options.imageBuffer));
  assert.ok(options.imageBuffer.length > 0);
  const imagemAnoNovo = fs.readFileSync(require('node:path').resolve(__dirname, '../../../image/Tico_Perfil_Reveillon_2027.jpg'));
  assert.deepEqual(options.imageBuffer, imagemAnoNovo);
  assert.match(options.bodyText, /📅 Data:/);
  assert.match(options.bodyText, /🕒 Hora:/);
  assert.match(options.bodyText, /⏱️ Tempo ativo:/);
  assert.match(options.bodyText, /🌐 Status: Online/);
  assert.doesNotMatch(options.bodyText, /Versão:/);
  assert.match(options.bodyText, /MENU PRINCIPAL/);
  assert.doesNotMatch(options.bodyText, /Ping:/);
  assert.deepEqual(options.buttons.map(button => button.id), [
    'tico:menu:categories',
    'tico:menu:support',
  ]);
});

test('o menu principal privado usa o mesmo cartão ilustrado do grupo com dois botões', async () => {
  chamadas.length = 0;
  const privateJid = '5511777777777@s.whatsapp.net';
  const privateMsg = { key: { remoteJid: privateJid } };

  await principal.handleMenu(
    sock, privateMsg, privateJid, '/menu', getPrefix, null,
    { modoInterface: 'interativo' }
  );

  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].tipo, 'menu');
  assert.equal(chamadas[0].jid, privateJid);
  const options = chamadas[0].options;
  assert.equal(options.subtitle, 'Uso privado gratuito, sem assinatura');
  assert.equal(options.title, '🔥 TICO BOT 🔥');
  assert.ok(Buffer.isBuffer(options.imageBuffer));
  assert.ok(options.imageBuffer.length > 0);
  const imagemAnoNovo = fs.readFileSync(require('node:path').resolve(__dirname, '../../../image/Tico_Perfil_Reveillon_2027.jpg'));
  assert.deepEqual(options.imageBuffer, imagemAnoNovo);
  assert.match(options.bodyText, /MENU PRINCIPAL/);
  assert.deepEqual(options.buttons.map(button => button.id), [
    'tico:menu:categories',
    'tico:menu:support',
  ]);
  const respostaRapida = id => ({
    interactiveResponseMessage: {
      nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id }) },
    },
  });
  assert.equal(extractInteractiveCommand(respostaRapida('tico:menu:categories')), '/menu categorias');
  assert.equal(extractInteractiveCommand(respostaRapida('tico:menu:support')), '/menu suporte');
});

test('o menu principal privado LID também usa o mesmo cartão ilustrado com dois botões', async () => {
  chamadas.length = 0;
  const privateJid = '123456789012345@lid';
  const privateMsg = { key: { remoteJid: privateJid } };

  await principal.handleMenu(
    sock, privateMsg, privateJid, '/menu', getPrefix, null,
    { modoInterface: 'interativo' }
  );

  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].tipo, 'menu');
  assert.equal(chamadas[0].jid, privateJid);
  assert.equal(chamadas[0].options.subtitle, 'Uso privado gratuito, sem assinatura');
  assert.ok(Buffer.isBuffer(chamadas[0].options.imageBuffer));
  assert.deepEqual(chamadas[0].options.buttons.map(button => button.id), [
    'tico:menu:categories',
    'tico:menu:support',
  ]);
});

test('flags legadas de interface não removem as categorias Native Flow', async () => {
  chamadas.length = 0;

  await principal.handleMenu(
    sock, msg, GROUP, '/menu categorias', getPrefix, null,
    { modoInterface: 'tradicional', modoGratis: true }
  );

  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].tipo, 'lista');
  const options = chamadas[0].options;
  assert.equal(options.title, '📋 CATEGORIAS DO TICO');
  const rows = options.sections[0].rows;
  assert.ok(rows.some(row => row.id === 'tico:menu:category:economy'));
  assert.ok(rows.some(row => row.id === 'tico:menu:category:stickers'));
  assert.equal(rows.at(-1).id, 'tico:menu:home');
});

test('Categorias abre uma lista com os nove grupos e o retorno ao menu principal', async () => {
  chamadas.length = 0;

  await principal.handleMenu(
    sock, msg, GROUP, '/menu categorias', getPrefix, null,
    { modoInterface: 'interativo' }
  );

  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].tipo, 'lista');
  const rows = chamadas[0].options.sections[0].rows;
  assert.equal(rows.length, 10);
  assert.deepEqual(rows.map(row => row.id), [
    'tico:menu:category:stickers',
    'tico:menu:category:admin',
    'tico:menu:category:games',
    'tico:menu:category:economy',
    'tico:menu:category:pets',
    'tico:menu:category:relationships',
    'tico:menu:category:tools',
    'tico:menu:category:downloads',
    'tico:menu:category:football',
    'tico:menu:home',
  ]);
});

test('títulos de todas as categorias e opções cabem nos limites de listas do WhatsApp', async () => {
  chamadas.length = 0;
  const categorias = principal._helpers.CATEGORIAS;

  for (const categoria of categorias) {
    assert.ok(categoria.titulo.length <= 24, 'título de categoria excede 24 caracteres: ' + categoria.titulo);
    await principal.handleMenu(
      sock, msg, GROUP, '/menu categoria ' + categoria.id, getPrefix, null,
      { modoInterface: 'interativo' }
    );

    const rows = chamadas.at(-1).options.sections[0].rows;
    for (const row of rows) {
      assert.ok(row.title.length <= 24, 'opção excede 24 caracteres: ' + row.title);
    }
    assert.ok(rows.length <= 10, 'categoria excede o máximo de dez opções: ' + categoria.id);
  }
});

test('uma categoria abre apenas os menus associados a ela e oferece retorno', async () => {
  chamadas.length = 0;

  await principal.handleMenu(
    sock, msg, GROUP, '/menu categoria economy', getPrefix, null,
    { modoInterface: 'interativo' }
  );

  assert.equal(chamadas.length, 1);
  const options = chamadas[0].options;
  assert.match(options.title, /Economia & Mercado/);
  assert.deepEqual(options.sections[0].rows.map(row => row.id), [
    'tico:menu:open:menuprata',
    'tico:menu:open:menumarket',
    'tico:menu:open:lojasementes',
    'tico:menu:open:menuroubar',
    'tico:menu:open:menusec',
    'tico:menu:categories',
  ]);
  const respostaLojaSementes = {
    listResponseMessage: {
      singleSelectReply: { selectedRowId: 'tico:menu:open:lojasementes' },
    },
  };
  assert.equal(extractInteractiveCommand(respostaLojaSementes), '/lojasementes');

  const routerSource = require('../../helpers/router-source');
  assert.match(routerSource, /matchCmd\(cmdWord, 'lojasementes'\)[\s\S]{0,240}handleLojaSementes/u);
});


test('categoria de jogos concentra quizzes, diversão e brincadeiras num único menu', async () => {
  chamadas.length = 0;

  await principal.handleMenu(
    sock, msg, GROUP, '/menu categoria games', getPrefix, null,
    { modoInterface: 'interativo' }
  );

  assert.equal(chamadas.length, 1);
  const options = chamadas[0].options;
  const rows = options.sections[0].rows;
  assert.match(options.title, /Diversão & Jogos/);
  assert.deepEqual(rows.map(row => row.id), [
    'tico:menu:open:menujogos',
    'tico:menu:open:menuppp',
    'tico:menu:categories',
  ]);
  assert.deepEqual(rows.map(row => row.title), [
    'Jogos & brincadeiras',
    'Pega, Pensa ou Passa',
    '↩️ Voltar às categorias',
  ]);
  assert.ok(!rows.some(row => row.id.includes('brincadeiras')),
    'não deve existir submenu independente de brincadeiras');
});

test('central de suporte informa a restrição VIP e apresenta opções válidas', async () => {
  chamadas.length = 0;

  await principal.handleMenu(
    sock, msg, GROUP, '/menu suporte', getPrefix, null,
    { modoInterface: 'interativo' }
  );

  assert.equal(chamadas.length, 1);
  const options = chamadas[0].options;
  assert.match(options.bodyText, /atendimento prioritário/);
  assert.match(options.bodyText, /Tico VIP ativo/);
  assert.deepEqual(options.sections[0].rows.map(row => row.id), [
    'tico:menu:support:vip',
    'tico:menu:support:plans',
    'tico:menu:home',
  ]);
});

test('grupos com configuração legada tradicional também recebem o menu interativo', async () => {
  chamadas.length = 0;
  const replies = [];
  const legacySock = {
    user: sock.user,
    async sendMessage(jid, payload) {
      replies.push({ jid, payload });
      return {};
    },
  };

  await principal.handleMenu(
    legacySock, msg, GROUP, '/menu', getPrefix, 'Administrador',
    { modoInterface: 'tradicional' }
  );

  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].tipo, 'menu');
  assert.equal(replies.length, 0);
  assert.deepEqual(chamadas[0].options.buttons.map(button => button.id), [
    'tico:menu:categories',
    'tico:menu:support',
  ]);
});

test.after(() => {
  interactive.sendNativeFlowMenu = originals.sendNativeFlowMenu;
  interactive.sendNativeFlowList = originals.sendNativeFlowList;
  delete require.cache[require.resolve('../../../src/handlers/menus/principal')];
  delete require.cache[require.resolve('../../../src/handlers/menus')];
  delete require.cache[require.resolve('../../../src/handlers/utilidade')];
});
