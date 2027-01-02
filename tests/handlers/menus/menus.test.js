'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const fs = require('node:fs');
const path = require('node:path');

const utilidade = require('../../../src/handlers/utilidade');
const diversao = require('../../../src/handlers/diversao');
const grupo = require('../../../src/handlers/grupo');
const figurinha = require('../../../src/handlers/figurinha');
const imagem = require('../../../src/handlers/imagem');
const aniversario = require('../../../src/handlers/aniversario');
const medieval = require('../../../src/handlers/medieval');
const futebol = require('../../../src/handlers/futebol-api');
const menus = require('../../../src/handlers/menus/index');
const { decorarMenuComandos, decorarMenuTico, enviarMenu } = require('../../../src/handlers/menus/helpers');
const { formatarCabecalhoMenu, formatarMensagemGeral } = require('../../../src/services/tico-messages/formatting');
const { envolverSocketTico } = require('../../../src/handlers/diversao/tico-ui');
const { extractInteractiveCommand } = require('../../../src/handlers/utilidade/play-interactive');
const { prefixMap } = require('../../../src/utils/persistence');

const jid = 'menus-test@g.us';
const msg = { key: { remoteJid: jid }, message: {} };
const getPrefix = () => '!';
const sentTexts = [];
const sock = {
  sendMessage: async (_jid, payload) => {
    if (typeof payload?.text === 'string') sentTexts.push(payload.text);
  },
};

async function renderMenu(name, action) {
  const before = sentTexts.length;
  await action();
  assert.ok(sentTexts.length > before, name + ' did not send a text menu');
  const text = sentTexts[sentTexts.length - 1];
  assert.ok(text.trim().length > 30, name + ' rendered an empty menu');
  assert.doesNotMatch(text, /\bundefined\b/, name + ' contains an undefined value');
  return text;
}

function assertFormatoOficial(text, nome, { permitirDescricoes = false } = {}) {
  const linhas = text.split(/\r?\n/u);
  const molduraSuperiorEsperada = '╭────── ⋆｡°✧°｡⋆ ──────╮';
  const molduraInferiorEsperada = '╰────── ⋆｡°✧°｡⋆ ──────╯';
  const larguraMoldura = stringWidth(molduraSuperiorEsperada);
  assert.equal(linhas[0], molduraSuperiorEsperada, nome + ' is missing the compact official header');
  let indiceFechoPrincipal = 2;
  while (indiceFechoPrincipal < linhas.length && !linhas[indiceFechoPrincipal].startsWith('╰')) indiceFechoPrincipal += 1;
  assert.ok(indiceFechoPrincipal < linhas.length, nome + ' is missing the closing frame');
  const tituloPrincipal = linhas.slice(1, indiceFechoPrincipal);
  assert.ok(tituloPrincipal.length > 0, nome + ' main title is missing');
  assert.ok(tituloPrincipal.every(linha => linha.startsWith('┋') && stringWidth(linha) <= larguraMoldura - 2),
    nome + ' main title exceeds the compact frame');
  assert.equal(linhas[indiceFechoPrincipal], molduraInferiorEsperada, nome + ' main frame is not compact');
  for (let i = indiceFechoPrincipal + 1; i < linhas.length; i += 1) {
    if (!linhas[i].startsWith('╭')) continue;
    let fecho = i + 1;
    while (fecho < linhas.length && !linhas[fecho].startsWith('╰')) fecho += 1;
    assert.ok(fecho < linhas.length, nome + ' section is missing its closing frame');
    const titulos = linhas.slice(i + 1, fecho);
    assert.ok(titulos.length > 0, nome + ' section title is missing');
    assert.ok(titulos.every(linha => stringWidth(linha) <= larguraMoldura - 2),
      nome + ' section title exceeds the compact frame');
    assert.equal(linhas[i], molduraSuperiorEsperada, nome + ' section frame is not compact');
    assert.equal(linhas[fecho], molduraInferiorEsperada, nome + ' section closing frame is not compact');
    assert.ok(titulos.every(linha => linha.startsWith('┋')), nome + ' section title loses the side marker');
    i = fecho;
  }
  assert.ok(text.includes('┋✦'), nome + ' is missing a marked title');
  assert.ok(text.includes('┋⟡') || text.includes('┋•'), nome + ' is missing command or information rows');
  assert.ok(
    linhas.every(linha => linha.startsWith('╭') || linha.startsWith('╰') || linha.startsWith('┋')),
    nome + ' contains a line that breaks the continuous left border'
  );
  assert.doesNotMatch(text, /🔥\s*Tico\s*🔥|╔════════|━━━━━━━━━━━━━━━━/u, nome + ' contains the old Tico header or dividers');
  if (!permitirDescricoes) {
    assert.doesNotMatch(text, /┋⟡ .*\s+[—–]\s+/u, nome + ' contains an individual command description');
  }
}

test('o formatador aplica a moldura oficial, mantém a lateral e remove descrições', () => {
  const menu = decorarMenuComandos([
    '╔══════════════════════╗',
    '🔥 Tico 🔥',
    '╚══════════════════════╝',
    '',
    '🎮 *MENU EXEMPLO*',
    '',
    '🧠 *JOGOS & DESAFIOS*',
    '  ▸ !quiz — iniciar um desafio',
    '  ▸ !cinema (alias: cinematel)',
    '',
    '💰 *RECOMPENSAS*',
    '  ▸ !pontos — consultar pontuação',
    '  • Informação preservada',
  ].join('\n'));

  assertFormatoOficial(menu, 'formatador');
  assert.ok(menu.includes('┋✦﹝🎮 MENU EXEMPLO﹞'));
  assert.ok(menu.includes('┋✦ 🧠 JOGOS &\n┋  DESAFIOS ✦'));
  assert.ok(menu.includes('┋⟡ !quiz'));
  assert.ok(menu.includes('┋⟡ !cinema'));
  assert.ok(menu.includes('┋⟡ !cinematel'));
  assert.ok(menu.includes('┋• Informação preservada'));
  assert.doesNotMatch(menu, /iniciar um desafio|consultar pontuação/u);
});

test('menus antigos com barra lateral preservam todas as secções e comandos', async () => {
  const legado = [
    '┏━ 🎂 MENU DE ANIVERSÁRIOS ━┓',
    '┋• 📝 *REGISTRO*',
    '┋  ▸ !reganiversario <DD/MM/AAAA>',
    '┋  ▸ !excluiraniversario',
    '┋• 📊 *CONSULTAS*',
    '┋  ▸ !meuaniversario',
    '┋  ▸ !listaniversarios',
    '┋• ⚙️ *SISTEMA*',
    '┋  ▸ !sistemaniversario',
    '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join('\n');
  const comandosEsperados = [
    '!reganiversario <DD/MM/AAAA>',
    '!excluiraniversario',
    '!meuaniversario',
    '!listaniversarios',
    '!sistemaniversario',
  ];

  const compacto = decorarMenuComandos(legado);
  const generico = decorarMenuTico(legado);
  assertFormatoOficial(compacto, 'menu legado');
  assertFormatoOficial(generico, 'menu legado genérico');
  for (const comando of comandosEsperados) {
    assert.ok(compacto.includes('┋⟡ ' + comando), 'compactador perdeu ' + comando);
    assert.ok(generico.includes(comando), 'formatador genérico perdeu ' + comando);
  }
  assert.ok(compacto.includes('┋✦ 📝 REGISTRO ✦'));
  assert.ok(compacto.includes('┋✦ 📊 CONSULTAS ✦'));
  assert.ok(compacto.includes('┋✦ ⚙️ SISTEMA ✦'));

  const aniversarioMenu = await renderMenu('aniversários com moldura antiga', () =>
    aniversario.handleMenuAniversario(sock, msg, jid, getPrefix));
  for (const comando of comandosEsperados) {
    assert.ok(aniversarioMenu.includes(comando), 'menuaniversario perdeu ' + comando);
  }
});

test('molduras de menus e secções permanecem compactas e títulos longos quebram linhas', () => {
  const menu = decorarMenuComandos([
    '🔐 *CONFIGURAÇÕES AVANÇADAS DE SEGURANÇA*',
    '',
    '*PERMISSÕES E CONTROLES ADMINISTRATIVOS*',
    '  ▸ !permlink <domínio>',
  ].join('\n'));
  const linhas = menu.split(/\r?\n/u);
  const superior = '╭────── ⋆｡°✧°｡⋆ ──────╮';
  const inferior = '╰────── ⋆｡°✧°｡⋆ ──────╯';
  const larguraMaximaTitulo = stringWidth(superior) - 2;

  let titulosLongosEncontrados = 0;
  for (let i = 0; i < linhas.length; i += 1) {
    if (!linhas[i].startsWith('╭')) continue;
    let fecho = i + 1;
    while (fecho < linhas.length && !linhas[fecho].startsWith('╰')) fecho += 1;
    assert.ok(fecho < linhas.length, 'menu heading is missing its closing frame');
    assert.equal(linhas[i], superior);
    assert.equal(linhas[fecho], inferior);
    const titulo = linhas.slice(i + 1, fecho);
    assert.ok(titulo.every(linha => stringWidth(linha) <= larguraMaximaTitulo));
    if (titulo.length > 1) titulosLongosEncontrados += 1;
    i = fecho;
  }
  assert.ok(titulosLongosEncontrados >= 2, 'both long menu and section titles should wrap without widening the frame');
});

test('cabeçalhos principais e de secção usam uma única função central e são preservados', () => {
  const principal = formatarCabecalhoMenu('MENU FUTEBOL E COMPETIÇÕES INTERNACIONAIS', {
    icone: '⚽',
    tipo: 'principal',
  });
  const secao = formatarCabecalhoMenu('COMPETIÇÕES INTERNACIONAIS E REGIONAIS', {
    icone: '🌍',
    tipo: 'secao',
  });
  const menu = [principal, '┋', secao, '┋⟡ !campeonato <código>'].join('\n');
  const linhas = menu.split(/\r?\n/u);

  for (let i = 0; i < linhas.length; i += 1) {
    if (!linhas[i].startsWith('╭')) continue;
    let fecho = i + 1;
    while (fecho < linhas.length && !linhas[fecho].startsWith('╰')) fecho += 1;
    assert.ok(fecho < linhas.length);
    const titulo = linhas.slice(i + 1, fecho);
    assert.ok(titulo.length > 1, 'long heading should wrap into real lines');
    assert.ok(titulo.every(linha => linha.startsWith('┋')));
    assert.ok(titulo.every(linha => stringWidth(linha) <= stringWidth('╭────── ⋆｡°✧°｡⋆ ──────╮') - 2));
    assert.equal(linhas[i], '╭────── ⋆｡°✧°｡⋆ ──────╮');
    assert.equal(linhas[fecho], '╰────── ⋆｡°✧°｡⋆ ──────╯');
    i = fecho;
  }

  assert.equal(formatarMensagemGeral(menu), menu, 'the socket formatter must not wrap an already formatted menu again');
});

test('MENU ADMINISTRATIVO usa a moldura compacta e preserva o título completo em duas linhas', () => {
  const cabecalho = formatarCabecalhoMenu('MENU ADMINISTRATIVO', {
    icone: '🛡️',
    tipo: 'principal',
  });
  const linhas = cabecalho.split(/\r?\n/u);

  assert.equal(linhas[0], '╭────── ⋆｡°✧°｡⋆ ──────╮');
  assert.equal(linhas[1], '┋✦﹝🛡️ MENU');
  assert.equal(linhas[2], '┋  ADMINISTRATIVO﹞');
  assert.equal(linhas[3], '╰────── ⋆｡°✧°｡⋆ ──────╯');
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[3]));
  assert.ok(linhas[1].includes('MENU'));
  assert.ok(linhas[2].includes('ADMINISTRATIVO'));
});

test('menu sem conteúdo não termina com uma linha lateral desnecessária', () => {
  const menu = decorarMenuComandos('', 'MENU VAZIO');
  const linhas = menu.split(/\r?\n/u);
  assert.equal(linhas[0], '╭────── ⋆｡°✧°｡⋆ ──────╮');
  assert.ok(stringWidth(linhas[1]) <= stringWidth(linhas[0]) - 2);
  assert.equal(linhas[2], '╰────── ⋆｡°✧°｡⋆ ──────╯');
  assert.ok(menu.includes('┋✦﹝📋 MENU VAZIO﹞'));
  assert.notEqual(menu.trimEnd().split(/\r?\n/u).at(-1), '┋');
});

test('todos os menus textuais ativos utilizam o padrão oficial', async () => {
  const cases = [
    ['utilidades', () => utilidade.handleMenuUtil(sock, msg, jid, getPrefix)],
    ['jogos', () => utilidade.handleMenuJogos(sock, msg, jid, getPrefix)],
    ['downloads', () => utilidade.handleMenuBaixar(sock, msg, jid, getPrefix)],
    ['alteradores', () => utilidade.handleAlteradores(sock, msg, jid, getPrefix)],
    ['casal', () => utilidade.handleMenuRelacionamento(sock, msg, jid, getPrefix)],
    ['filhos', () => utilidade.handleMenuFilho(sock, msg, jid, getPrefix)],
    ['administração', () => grupo.handleMenuAdm(sock, msg, jid, getPrefix)],
    ['Tico VIP', () => menus.handleMenuVip(sock, msg, jid, getPrefix)],
    ['figurinhas', () => figurinha.handleMenuFig(sock, msg, jid, getPrefix)],
    ['efeitos', () => imagem.handleMenuEfeitos(sock, msg, jid, '!')],
    ['aniversários', () => aniversario.handleMenuAniversario(sock, msg, jid, getPrefix)],
    ['futebol', () => futebol.handleFutebol(sock, msg, jid, getPrefix())],
    ['Prata', () => diversao.handleMenuPrata(sock, msg, jid, getPrefix)],
    ['sistema Prata', () => menus.handleSistemaPrata(sock, msg, jid, getPrefix)],
    ['sistema Pets', () => menus.handleSistemaPet(sock, msg, jid, getPrefix)],
    ['sistema Medieval', () => menus.handleSistemaMedieval(sock, msg, jid, getPrefix)],
    ['menu medieval', () => medieval.handleMenuMedieval(sock, msg, jid, getPrefix)],
    ['marketplace', () => diversao.handleMenuMarket(sock, msg, jid, getPrefix)],
    ['empregos', () => diversao.handleMenuWork(sock, msg, jid, getPrefix)],
    ['roubo', () => diversao.handleMenuRoubo(sock, msg, jid, getPrefix)],
    ['segurança', () => diversao.handleMenuSec(sock, msg, jid, getPrefix)],
  ];

  for (const [name, action] of cases) {
    assertFormatoOficial(await renderMenu(name, action), name, {
      permitirDescricoes: name.startsWith('sistema '),
    });
  }
});

test('menus activos não ganham um cabeçalho vazio ao passar pelo socket formatador', async () => {
  const textos = [];
  const sockDecorado = envolverSocketTico({
    async sendMessage(_jid, payload) {
      if (typeof payload?.text === 'string') textos.push(payload.text);
      return true;
    },
  });

  const casos = [
    ['utilidades', () => utilidade.handleMenuUtil(sockDecorado, msg, jid, getPrefix)],
    ['jogos', () => utilidade.handleMenuJogos(sockDecorado, msg, jid, getPrefix)],
    ['downloads', () => utilidade.handleMenuBaixar(sockDecorado, msg, jid, getPrefix)],
    ['alteradores', () => utilidade.handleAlteradores(sockDecorado, msg, jid, getPrefix)],
    ['casal', () => utilidade.handleMenuRelacionamento(sockDecorado, msg, jid, getPrefix)],
    ['filhos', () => utilidade.handleMenuFilho(sockDecorado, msg, jid, getPrefix)],
    ['administração', () => grupo.handleMenuAdm(sockDecorado, msg, jid, getPrefix)],
    ['Tico VIP', () => menus.handleMenuVip(sockDecorado, msg, jid, getPrefix)],
    ['figurinhas', () => figurinha.handleMenuFig(sockDecorado, msg, jid, getPrefix)],
    ['efeitos', () => imagem.handleMenuEfeitos(sockDecorado, msg, jid, '!')],
    ['aniversários', () => aniversario.handleMenuAniversario(sockDecorado, msg, jid, getPrefix)],
    ['futebol', () => futebol.handleFutebol(sockDecorado, msg, jid, getPrefix())],
    ['Prata', () => diversao.handleMenuPrata(sockDecorado, msg, jid, getPrefix)],
    ['sistema Prata', () => menus.handleSistemaPrata(sockDecorado, msg, jid, getPrefix)],
    ['sistema Pets', () => menus.handleSistemaPet(sockDecorado, msg, jid, getPrefix)],
    ['sistema Medieval', () => menus.handleSistemaMedieval(sockDecorado, msg, jid, getPrefix)],
    ['menu medieval', () => medieval.handleMenuMedieval(sockDecorado, msg, jid, getPrefix)],
    ['marketplace', () => diversao.handleMenuMarket(sockDecorado, msg, jid, getPrefix)],
    ['empregos', () => diversao.handleMenuWork(sockDecorado, msg, jid, getPrefix)],
    ['roubo', () => diversao.handleMenuRoubo(sockDecorado, msg, jid, getPrefix)],
    ['segurança', () => diversao.handleMenuSec(sockDecorado, msg, jid, getPrefix)],
  ];

  for (const [nome, executar] of casos) {
    const antes = textos.length;
    await executar();
    assert.ok(textos.length > antes, nome + ' não enviou texto pelo socket decorado');
    const texto = textos[textos.length - 1];
    assert.doesNotMatch(texto, /┋✦ ⋆｡°✧°｡⋆ ✦/u, nome + ' recebeu um cabeçalho vazio');
    assert.ok(texto.includes('┋✦﹝'), nome + ' perdeu o título do menu');
    assert.ok(texto.includes('┋⟡') || texto.includes('┋•'), nome + ' perdeu o conteúdo do menu');
  }
});

test('menus explicativos que usam o formatador genérico não criam cabeçalhos vazios', async () => {
  const textos = [];
  const sockDecorado = envolverSocketTico({
    async sendMessage(_jid, payload) {
      if (typeof payload?.text === 'string') textos.push(payload.text);
      return true;
    },
  });

  await diversao.handleSistemaPrata(sockDecorado, msg, jid, getPrefix);
  await diversao.handleSistemaPet(sockDecorado, msg, jid, getPrefix);
  await enviarMenu(
    sockDecorado,
    msg,
    jid,
    'O atendimento por chamado está disponível no privado.',
    '💬 SUPORTE DO TICO'
  );

  assert.equal(textos.length, 3);
  assert.match(textos[0], /^╭────── ⋆｡°✧°｡⋆ ──────╮/u);
  assert.match(textos[0], /┋✦﹝💵 COMO\n┋  FUNCIONA A\n┋  ECONOMIA﹞/u);
  assert.match(textos[1], /^╭────── ⋆｡°✧°｡⋆ ──────╮/u);
  assert.match(textos[1], /┋✦﹝📘 COMO\n┋  FUNCIONA O TICO\n┋  PETS﹞/u);
  assert.match(textos[2], /^╭────── ⋆｡°✧°｡⋆ ──────╮/u);
  assert.match(textos[2], /┋✦﹝💬 SUPORTE DO\n┋  TICO﹞/u);
  for (const texto of textos) {
    assert.doesNotMatch(texto, /┋✦ ⋆｡°✧°｡⋆ ✦|╔════════/u);
    assert.ok(texto.trim().length > 40);
  }
});

test('menus do índice principal são disponibilizados pela navegação interativa', () => {
  const principalSource = fs.readFileSync(path.resolve(__dirname, '../../../src/handlers/menus/principal.js'), 'utf8');
  assert.match(principalSource, /sendNativeFlowMenu/);
  assert.match(principalSource, /sendNativeFlowList/);
  assert.doesNotMatch(principalSource, /criarTextoMenuTradicional|enviarMensagemSemCartao/u);
});

test('/menu privado usa cartão ilustrado e seletor compacto single_select nas categorias', async () => {
  const jidPrivado = '5511999999999@s.whatsapp.net';
  const msgPrivada = { key: { remoteJid: jidPrivado }, message: {} };
  const relays = [];
  let sendMessageCalls = 0;
  let uploadCalls = 0;
  const sockInterativo = {
    user: { id: '5511888888888@s.whatsapp.net' },
    waUploadToServer: async () => {
      uploadCalls += 1;
      return {
        mediaUrl: 'https://mmg.whatsapp.net/menu-integration-image-test',
        directPath: '/v/t62.7118-24/menu-integration-image-test',
      };
    },
    relayMessage: async (destino, message, options) => {
      relays.push({ destino, message, options });
      return 'SERVER-ACK-' + relays.length;
    },
    sendMessage: async () => {
      sendMessageCalls += 1;
      return {};
    },
  };
  const getButtons = message => message.interactiveMessage.nativeFlowMessage.buttons;
  const getParams = button => JSON.parse(button.buttonParamsJson);
  const answer = id => ({
    interactiveResponseMessage: {
      nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id }) },
    },
  });
  const assertPrivateRelay = relay => {
    assert.equal(relay.destino, jidPrivado);
    assert.deepEqual(relay.options.additionalNodes.map(node => node.tag), ['biz']);
    assert.equal(relay.options.additionalNodes[0].content[0].attrs.type, 'native_flow');
    assert.equal(relay.options.additionalNodes[0].content[0].content[0].attrs.name, 'mixed');
    assert.equal(relay.options.awaitServerAck, true);
  };

  await menus.handleMenu(sockInterativo, msgPrivada, jidPrivado, '/menu', () => '/');

  assert.equal(relays.length, 1, 'o /menu privado não enviou o cartão principal pelo relay');
  assert.equal(sendMessageCalls, 0, 'o menu privado não deve usar sendMessage');
  assertPrivateRelay(relays[0]);
  const menuPrincipal = relays[0].message.interactiveMessage;
  assert.ok(menuPrincipal, 'o menu principal não usa interactiveMessage');
  assert.equal(menuPrincipal.header.title, '🔥 TICO BOT 🔥');
  assert.equal(menuPrincipal.header.hasMediaAttachment, true);
  assert.equal(menuPrincipal.header.imageMessage.url, 'https://mmg.whatsapp.net/menu-integration-image-test');
  assert.equal(uploadCalls, 1, 'a imagem do menu principal deve ser enviada no upload do Baileys');
  const botoesPrincipal = getButtons(relays[0].message);
  assert.deepEqual(botoesPrincipal.map(button => button.name), ['quick_reply', 'quick_reply']);
  const idsPrincipais = botoesPrincipal.map(getParams).map(params => params.id);
  assert.deepEqual(idsPrincipais, ['tico:menu:categories', 'tico:menu:support']);
  assert.equal(extractInteractiveCommand(answer(idsPrincipais[0])), '/menu categorias');
  assert.equal(extractInteractiveCommand(answer(idsPrincipais[1])), '/menu suporte');

  const answerRow = id => ({
    listResponseMessage: {
      singleSelectReply: { selectedRowId: id },
    },
  });

  await menus.handleMenu(sockInterativo, msgPrivada, jidPrivado, '/menu categorias', () => '/');
  assert.equal(relays.length, 2, 'as categorias não foram enviadas como Native Flow');
  assertPrivateRelay(relays[1]);
  const botoesCategorias = getButtons(relays[1].message);
  assert.equal(botoesCategorias.length, 1, 'o privado deve usar um seletor compacto');
  assert.equal(botoesCategorias[0].name, 'single_select');
  const paramsCategorias = getParams(botoesCategorias[0]);
  assert.equal(paramsCategorias.title, 'Ver categorias');
  const jogos = paramsCategorias.sections.flatMap(section => section.rows)
    .find(row => row.id === 'tico:menu:category:games');
  assert.ok(jogos, 'a lista de categorias não contém jogos');
  assert.equal(extractInteractiveCommand(answerRow(jogos.id)), '/menu categoria games');

  await menus.handleMenu(sockInterativo, msgPrivada, jidPrivado, '/menu categoria games', () => '/');
  assert.equal(relays.length, 3, 'a categoria não abriu o submenu Native Flow');
  assertPrivateRelay(relays[2]);
  const submenu = getButtons(relays[2].message);
  assert.equal(submenu.length, 1);
  assert.equal(submenu[0].name, 'single_select');
  const paramsSubmenu = getParams(submenu[0]);
  const abrirJogos = paramsSubmenu.sections.flatMap(section => section.rows)
    .find(row => row.id === 'tico:menu:open:menujogos');
  assert.ok(abrirJogos);
  assert.equal(extractInteractiveCommand(answerRow(abrirJogos.id)), '/menujogos');
});

test('/menuadm contém categorias e comandos sem cabeçalho ou explicações antigas', async () => {
  const menu = await renderMenu('administração', () =>
    grupo.handleMenuAdm(sock, msg, jid, getPrefix));
  assertFormatoOficial(menu, 'menuadm');
  assert.match(menu, /┋✦ ⚠️ ADVERTÊNCIAS\n┋  & MODERAÇÃO ✦/u);
  assert.match(menu, /┋✦ ⚙️ CONFIGURAÇÕES\n┋  & SEGURANÇA ✦/u);
  for (const comando of [
    '!listamembros', '!listaadm', '!tempo', '!promover', '!rebaixar',
    '!ban', '!mute', '!desmute',
    '!aceitar [qtd]', '!recusar [qtd]', '!limparwarns', '!grupoinfo',
    '!bvpadrao', '!backupvip', '!fixargrupo', '!enquete', '!rankprata',
    '!atividade', '!atividade semanal', '!rankativo', '!atvverificar',
    '!atividade on', '!atividade off', '!atvmeta 100',
    '!atvpendente', '!remover', '!manter',
  ]) assert.ok(menu.includes(comando), 'menuadm should include ' + comando);
  assert.doesNotMatch(menu, /@|marque uma pessoa|marque duas pessoas/iu);
  for (const comando of [
    '!antilink',
    '!antilinkgp',
    '!antipalavra',
    '!antipalavra add/del <palavra>', '!antipalavra lista',
    '!antivideo',
    '!antiimg',
    '!antiaudio',
    '!antidoc',
    '!anticontato',
    '!antisticker',
    '!antiloc',
    '!anticatalogo',
    '!antistatus',
  ]) assert.ok(menu.includes('┋⟡ ' + comando), 'menuadm should include ' + comando);
  assert.doesNotMatch(menu, /antistatusgrupo/u);
  assert.doesNotMatch(menu, /┋⟡ !on\/off|┋⟡ !del \/ adv \/ ban|!antivideo \/ antiimg \/ antiaudio/u);
  assert.doesNotMatch(menu, /atividade pendente|atividade meta|atividade verificar/u);
  assert.doesNotMatch(menu, /DICAS DE USO|PERMISSÕES|CENTRAL DE ADMINISTRAÇÃO|listar participantes do grupo/u);
});

test('/menucasal apresenta comandos, variantes e aliases sem descrições', async () => {
  const menu = await renderMenu('casal', () =>
    utilidade.handleMenuRelacionamento(sock, msg, jid, getPrefix));
  assertFormatoOficial(menu, 'menucasal');
  for (const comando of [
    '!namorar', '!casar', '!abraço', '!abraco',
    '!cinema', '!cinematel', '!status', '!aniversariocasal', '!xpdobro',
    '!rankcasais', '!duelodecasais', '!lojacasal',
    '!arvore', '!enfeite', '!presente',
  ]) assert.ok(menu.includes(comando), 'menucasal should include ' + comando);
  assert.ok(menu.includes('┋✦ 🎄 EVENTO DE\n┋  NATAL ✦'));
  assert.ok(menu.includes('┋• Durante o evento, !presente também resgata o presente de Natal.'));
  assert.doesNotMatch(menu, /!arvore (?:status|periodo|encerrar)/u);
  assert.doesNotMatch(menu, /@|marque uma pessoa|marque duas pessoas/iu);

  const menuPrefixoPersonalizado = await renderMenu('casal com prefixo personalizado', () =>
    utilidade.handleMenuRelacionamento(sock, msg, jid, () => '#'));
  assert.ok(menuPrefixoPersonalizado.includes('#arvore'));
  assert.ok(menuPrefixoPersonalizado.includes('#enfeite'));
  assert.ok(menuPrefixoPersonalizado.includes('#presente'));
  assert.ok(menuPrefixoPersonalizado.includes('Durante o evento, #presente também resgata o presente de Natal.'));
  assert.doesNotMatch(menuPrefixoPersonalizado, /!arvore|!enfeite/u);

  const routerSource = require('../../helpers/router-source');
  assert.match(routerSource, /matchCmd\(cmdWord, 'abraco'\)[\s\S]{0,180}handleAbraco/u);
  assert.match(routerSource, /matchCmd\(cmdWord, 'status'\)[\s\S]{0,180}handleStatus/u);
  assert.doesNotMatch(routerSource, /matchCmd\(cmdWord, 'statu'\)/u);
});

test('/menufilho mantém os parâmetros de adoção e renomeação', async () => {
  const menu = await renderMenu('filhos', () =>
    utilidade.handleMenuFilho(sock, msg, jid, () => '.'));
  assertFormatoOficial(menu, 'menufilho');
  for (const comando of [
    '.tentarfilho', '.adotarfilho [nome]', '.adotarfilho',
    '.adotarfilho aceitar', '.adotarfilho recusar', '.adotarfilho cancelar',
    '.filho',
    '.alimentarfilho "nome"',
    '.dormirfilho "nome"',
    '.carinhofilho "nome"',
    '.brincarfilho "nome" <brinquedo>',
    '.remediofil <nome>',
    '.renomearfilho "nome actual" | novo nome',
    '.lojafamilia',
  ]) assert.ok(menu.includes(comando), 'menufilho should include ' + comando);
  assert.ok(menu.includes('Cada tratamento custa 300 Pratas e trata uma criança por vez.'));
  assert.doesNotMatch(menu, /@|marque uma pessoa|marque duas pessoas/iu);
  assert.doesNotMatch(menu, /COMO FUNCIONA|escolha o número|ATRIBUTOS/u);
});

test('/menuutilidades mostra o comando sem marcador de pessoa', async () => {
  const menu = await renderMenu('utilidades', () =>
    utilidade.handleMenuUtil(sock, msg, jid, getPrefix));
  assertFormatoOficial(menu, 'menuutilidades');
  assert.ok(menu.includes('!fofoca'));
  assert.ok(menu.includes('!tts <texto>'));
  assert.doesNotMatch(menu, /@|marque uma pessoa|marque duas pessoas/iu);
});

test('/menuvip preserva benefícios essenciais, preço e comandos úteis', async () => {
  const menu = await renderMenu('Tico VIP', () =>
    menus.handleMenuVip(sock, msg, jid, () => '#'));
  assertFormatoOficial(menu, 'menuvip');
  assert.ok(menu.includes('┋✦﹝👑 TICO VIP﹞'));
  assert.ok(menu.includes('R$ 6,99 por mês, por grupo'));
  for (const comando of [
    '#backupvip', '#restaurarvip', '#suportevip <mensagem>', '#planos',
    '#pagamento vip', '#paguei <CÓDIGO>', '#statuspagamento <CÓDIGO>',
    '#minhamensalidade', '#vipchamados', '#vipresolver <CÓDIGO>',
  ]) assert.ok(menu.includes(comando), 'menuvip should include ' + comando);
});

test('menufig mantém comandos de stickers, conversão e áudio sem descrições', async () => {
  const menu = await renderMenu('figurinhas', () =>
    figurinha.handleMenuFig(sock, msg, jid, getPrefix));
  assertFormatoOficial(menu, 'menufig');
  for (const comando of [
    '!s', '!f', '!roubarfig', '!rename <texto>', '!r <texto>',
    '!attp', '!attp2', '!attp3', '!brat <texto>', '!figtexto <texto>',
    '!qc <texto>', '!qc2 <texto>', '!emojimix <emoji+emoji>', '!emoji <emoji>',
    '!gif', '!desfig', '!toimg', '!togif', '!sa', '!saudio', '!splay <som>',
    '!cortaraudio <segundos>', '!estourar', '!fig <tema>', '!figemoji',
    '!figroblox', '!figmeme', '!figcoreana', '!figraiva',
    '!figengracada', '!figdesenho', '!pesquisafig',
  ]) assert.ok(menu.includes(comando), 'menufig should include ' + comando);
  assert.ok(!menu.includes('!renamefig'), 'menufig must not expose the removed !renamefig alias');
  assert.ok(!menu.includes('!renomearfig'), 'menufig must not expose the removed !renomearfig alias');
  const routerSource = require('../../helpers/router-source');
  assert.doesNotMatch(routerSource, /matchCmd(?:Start)?\([^\n]*(?:renamefig|renomearfig)/u,
    'the router must not register either removed command alias');
});

test('menu de efeitos não transforma o aviso de imagens em comando', async () => {
  const menu = await renderMenu('efeitos', () =>
    imagem.handleMenuEfeitos(sock, msg, jid, '!'));
  assertFormatoOficial(menu, 'menuefeitos');
  for (const comando of [
    '!blur', '!desfazer', '!nitido', '!pb', '!pbiphone', '!negativo',
    '!espelhar', '!flipv', '!girar', '!pixelar', '!cartoon',
    '!cinemaimg', '!old', '!polaroid', '!corecore', '!glitch',
    '!vinheta', '!radiancia', '!sfundo',
  ]) assert.ok(menu.includes(comando), 'menuefeitos should include ' + comando);
  assert.doesNotMatch(menu, /Apenas imagens suportam|!sfundo, !radiancia/u);
});

test('/menuwork apresenta os comandos atuais do Tico CLT no formato oficial', async () => {
  const menu = await renderMenu('empregos', () =>
    diversao.handleMenuWork(sock, msg, jid, () => '#'));
  assertFormatoOficial(menu, 'menuwork');
  for (const comando of [
    '#empresa criar <nome>',
    'TAXA DE ABERTURA: 2.500 PRATAS',
    '#empresa add <valor>',
    '#empresa saque <valor>',
    '#empresa equipe',
    '#empresa extrato',
    '#empresa 13',
    '#empresa ben',
    '#empresa ben add @pessoa | categoria | valor',
    '#empresa ben rm @pessoa | categoria',
    '#empresa ben pagar @pessoa',
    '#empresa demitir @pessoa',
    '#vaga @pessoa | cargo | salário | mensagem',
    '#vagas',
    '#vaga sim',
    '#vaga nao',
    '#cargos',
    '#contrato',
    '#folha',
    '#work',
    '#ferias pedir <dias>',
    '#ben',
    '#demissao',
    '#clt',
  ]) {
    assert.ok(menu.replace(/\r?\n┋  /gu, ' ').includes(comando), 'menuwork should include ' + comando);
  }
  assert.doesNotMatch(menu, /08h às 23h|40 minutos|AVISOS DO TICO|#escolheremprego/u);

  const routerSource = require('../../helpers/router-source');
  for (const alias of ['vaga', 'vagas', 'ben', 'clt', 'demissao']) {
    assert.ok(routerSource.includes("matchCmd(cmdWord, '" + alias + "')"), 'alias curto ausente: ' + alias);
  }
  for (const alias of ['proporvaga', 'aceitarproposta', 'recusarproposta', 'demitirfuncionario']) {
    assert.ok(routerSource.includes("matchCmd(cmdWord, '" + alias + "')"), 'alias legado ausente: ' + alias);
  }
  assert.ok(routerSource.includes("matchCmd(cmdWord, 'aceitar')") &&
    routerSource.includes('grupoHandler.handleAceitar'), 'o comando /aceitar geral continua com o handler de grupos');
  assert.ok(routerSource.includes("matchCmd(cmdWord, 'recusar')") &&
    routerSource.includes('grupoHandler.handleRecusar'), 'o comando /recusar geral continua com o handler de grupos');
});

test('/menuwork usa o prefixo central configurado para o grupo', async () => {
  const prefixoAnterior = prefixMap.get(jid);
  const tinhaPrefixoAnterior = prefixMap.has(jid);

  try {
    for (const prefixo of ['?', '•', '*', String.fromCodePoint(0x1F539)]) {
      prefixMap.set(jid, prefixo);
      const menu = await renderMenu('empregos prefixo personalizado', () =>
        diversao.handleMenuWork(sock, msg, jid, () => prefixo));
      assertFormatoOficial(menu, 'menuwork');

      for (const comando of [
        prefixo + 'empresa criar <nome>',
        prefixo + 'empresa equipe',
        prefixo + 'empregos',
        prefixo + 'vaga @pessoa | cargo | salário | mensagem',
        prefixo + 'contrato',
        prefixo + 'work',
        prefixo + 'bolsa solicitar',
        prefixo + 'clt',
      ]) {
        assert.ok(menu.replace(/\r?\n┋  /gu, ' ').includes(comando),
          'menuwork deve preservar o comando com prefixo personalizado: ' + comando);
      }
      assert.ok(menu.includes('┋⟡ ' + prefixo),
        'menuwork deve classificar o prefixo personalizado como comando');
    }
  } finally {
    if (tinhaPrefixoAnterior) prefixMap.set(jid, prefixoAnterior);
    else prefixMap.delete(jid);
  }
});

test('todos os menus textuais usam a resolução centralizada do prefixo do grupo', async () => {
  const prefixoAnterior = prefixMap.get(jid);
  const tinhaPrefixoAnterior = prefixMap.has(jid);
  const prefixoPersonalizado = '?';
  const getPrefixPersonalizado = () => prefixoPersonalizado;

  const casos = [
    ['utilidades', () => utilidade.handleMenuUtil(sock, msg, jid, getPrefixPersonalizado)],
    ['jogos', () => utilidade.handleMenuJogos(sock, msg, jid, getPrefixPersonalizado)],
    ['administração', () => grupo.handleMenuAdm(sock, msg, jid, getPrefixPersonalizado)],
    ['Tico VIP', () => menus.handleMenuVip(sock, msg, jid, getPrefixPersonalizado)],
    ['figurinhas', () => figurinha.handleMenuFig(sock, msg, jid, getPrefixPersonalizado)],
    ['aniversários', () => aniversario.handleMenuAniversario(sock, msg, jid, getPrefixPersonalizado)],
    ['sistema Pets', () => menus.handleSistemaPet(sock, msg, jid, getPrefixPersonalizado)],
    ['Prata', () => diversao.handleMenuPrata(sock, msg, jid, getPrefixPersonalizado)],
    ['marketplace', () => diversao.handleMenuMarket(sock, msg, jid, getPrefixPersonalizado)],
    ['medieval', () => medieval.handleMenuMedieval(sock, msg, jid, getPrefixPersonalizado)],
    ['empregos', () => diversao.handleMenuWork(sock, msg, jid, getPrefixPersonalizado)],
    ['roubo', () => diversao.handleMenuRoubo(sock, msg, jid, getPrefixPersonalizado)],
    ['segurança', () => diversao.handleMenuSec(sock, msg, jid, getPrefixPersonalizado)],
  ];

  try {
    prefixMap.set(jid, prefixoPersonalizado);
    for (const [nome, executar] of casos) {
      const menu = await renderMenu(nome + ' com prefixo personalizado', executar);
      assert.ok(menu.includes('┋⟡ ?'), nome + ' não utilizou o prefixo configurado centralmente');
    }

    await renderMenu('menu genérico com prefixo personalizado', () =>
      enviarMenu(sock, msg, jid, '*SEÇÃO*\n?comando', 'MENU GENÉRICO'));
    const menuGenerico = sentTexts[sentTexts.length - 1];
    assert.ok(menuGenerico.includes('┋⟡ ?comando'),
      'enviarMenu também deve usar a resolução centralizada do prefixo');
  } finally {
    if (tinhaPrefixoAnterior) prefixMap.set(jid, prefixoAnterior);
    else prefixMap.delete(jid);
  }
});

test('menus de economia e jogos preservam os comandos centrais e opções', async () => {
  const prata = await renderMenu('Prata', () =>
    diversao.handleMenuPrata(sock, msg, jid, getPrefix));
  assertFormatoOficial(prata, 'menuprata');
  for (const comando of [
    '!prata', '!gold', '!real', '!reais', '!give', '!pix', '!pixmulti',
    '!pixtodos', '!givepesca', '!doarprata', '!garimpar', '!minerar',
    '!explorar', '!pesquisar', '!emprestimo <valor>', '!divida',
    '!historicobanco', '!pescar', '!rankingpesca',
    '!fazenda', '!plantar <cultura> [quantidade]', '!colher',
  ]) assert.ok(prata.includes(comando), 'menuprata should include ' + comando);
  assert.doesNotMatch(prata, /@|marque uma pessoa|marque duas pessoas/iu);

  const jogos = await renderMenu('jogos', () =>
    utilidade.handleMenuJogos(sock, msg, jid, getPrefix));
  assertFormatoOficial(jogos, 'menujogos');
  for (const comando of [
    '!menuprata', '!missao', '!garimpar', '!minerar', '!explorar',
    '!pesquisar', '!minerios', '!banco', '!resgatar', '!extrato', '!rankprata',
    '!quiz', '!quizhelp', '!quizfut', '!quizfutebol', '!quizgeo', '!quizhis',
    '!quizmat', '!quizctec', '!quizbsq', '!quizanime', '!quiztiktok',
    '!quizmoda', '!anagrama', '!ppt', '!forca', '!forca ajuda', '!forca dica',
    '!forca status', '!letra <letra>', '!chutar <palavra>', '!adivinha',
    '!contas', '!charada', '!charadas', '!termo', '!palpite', '!resp', '!tentar <palavra>',
    '!velha', '!jogar <1-9>', '!batata', '!passar', '!duelo',
    '!dado [lados]', '!moeda', '!rolar <mín> <máx>',
    '!8ball <pergunta>', '!sorte', '!animal', '!memoria', '!superpoder',
    '!vilao', '!heroi', '!previsao', '!segredo', '!detetive', '!sobrevivencia',
    '!campeonatozoeira', '!dilema', '!palavra', '!numero [facil/normal/dificil]',
    '!numero <palpite>', '!numero dica', '!numero status', '!numero desistir',
    '!eununca', '!verdadeoudesafio', '!confissao', '!fortuna', '!brincadeiras',
    '!menuppp', '!ship', '!compatibilidade', '!crush', '!aura', '!gay',
    '!hetero', '!hétero', '!lesbica', '!trans', '!sexo', '!mimica',
    '!baterfalta', '!roletarussa2', '!roletarussa3',
    '!tapa', '!matar',
    '!elogio', '!cantada', '!xingar',
    '!julgamento', '!maldizer', '!fofoca', '!podre', '!frango', '!safadeza',
    '!corno', '!gado', '!peitudo', '!pauzudo', '!bundudo', '!gordo', '!cuzudo',
    '!bucetudo', '!apostar <valor>', '!slots [valor]', '!corrida [valor]',
    '!roletarussa', '!morte', '!tiro', '!falta',
    '!pontos', '!rankjogos', '!pescar', '!varas', '!iscas', '!inventariopesca',
    '!sellpesca', '!givepesca', '!rankingpesca', '!statspesca', '!menufutebol',
    '!brasileirao [A/B/C/D]', '!brasileiraojg', '!rodada [A/B/C/D] [grupo]',
    '!champions', '!premier', '!laliga', '!bundesliga', '!seriea', '!ligue1',
    '!portuguesa', '!eredivisie', '!mundial', '!mundialjg',
    '!classificacao <código>', '!jogos [código] [datas]', '!clubes <código>',
    '!artilheiros <código> [n]',
  ]) assert.ok(jogos.includes(comando), 'menujogos should include ' + comando);

  assert.ok(jogos.includes('┋⟡ !julgamento\n┋⟡ !maldizer\n┋⟡ !fofoca'));
  assert.ok(!jogos.includes('@'), 'menujogos must not display @ mentions');
  assert.doesNotMatch(jogos, /┋• (Categoria: basquete|Somente em grupos|No privado e em grupos|Requer responder a uma mensagem)/u, 'menujogos must show commands without usage observations');




  assert.doesNotMatch(jogos, /!quizbsq \\(basquete\\)|!roletarussa3 \\(somente em grupos\\)|!tapa respondendo uma mensagem|!matar respondendo uma mensagem|!roletarussa \\(privado ou grupo\\)/u);
  assert.ok(!jogos.includes('marque uma pessoa'), 'menujogos must show command names only');
  assert.ok(jogos.includes('┋• Cada acerto: +450 Pratas e +10 pontos'));
  assert.ok(jogos.includes('┋• Bônus diário: 3 acertos = +500 Pratas extras'));
  const linhasDeComando = jogos.split(/\r?\n/u).filter(linha => linha.startsWith('┋⟡ '));
  assert.ok(linhasDeComando.every(linha => !linha.includes(' / ')),
    'menujogos must show one command per line');
  assert.equal(typeof diversao.handleBrincadeiras, 'undefined',
    'the standalone brincadeiras menu handler must be removed');
});

test('menu VIP inclui o Tico VIP Comunidade e os comandos integrados', async () => {
  const vipMenu = await renderMenu('Tico VIP atualizado', () =>
    menus.handleMenuVip(sock, msg, jid, getPrefix));
  assertFormatoOficial(vipMenu, 'menuvip');
  // Títulos longos podem quebrar em mais de uma linha dentro da moldura fixa.
  const vipMenuSemQuebras = vipMenu.replace(/\r?\n┋\s+/gu, ' ');
  for (const value of [
    'TICO VIP COMUNIDADE',
    '!comunidade',
    '!comgrupos',
    '!botconfig',
    '!msgadd 08:00',
    'acesso antecipado',
    'prioridade na fila de downloads',
  ]) assert.ok(vipMenuSemQuebras.toLowerCase().includes(value.toLowerCase()), 'menuvip should include ' + value);

  const adminMenu = await renderMenu('administração atualizada', () =>
    grupo.handleMenuAdm(sock, msg, jid, getPrefix));
  assert.ok(adminMenu.includes('!vipnovidade <mensagem>'));
  const adminMenuSemQuebras = adminMenu.replace(/\r?\n┋\s+/gu, ' ');
  for (const comando of [
    '!promovermoderador',
    '!rebaixarmoderador',
    '!moderadores',
    '!ban',
    '!mute',
    '!desmute',
    '!mutados',
    '!reportar',
    '!rmreporte',
    '!delete',
    '!filtros',
  ]) {
    assert.ok(
      adminMenuSemQuebras.toLowerCase().includes(comando.toLowerCase()),
      'menu administrativo deve documentar ' + comando
    );
  }
});

test('menus de marketplace, pets e sistema medieval preservam os parâmetros', async () => {
  const market = await renderMenu('marketplace', () =>
    diversao.handleMenuMarket(sock, msg, jid, getPrefix));
  for (const comando of [
    '!avenda [página]', '!buscaroferta <item>', '!buscaoferta <item>',
    '!ofertar <item> <preço> <quantidade>', '!minhasofertas', '!mesofertas',
    '!buyoferta <vendedor> <item> <quantidade>', '!historicomarket',
    '!mercadohistorico',
  ]) assert.ok(market.includes(comando), 'menumarket should include ' + comando);

  const medievalMenu = await renderMenu('medieval', () =>
    medieval.handleMenuMedieval(sock, msg, jid, getPrefix));
  for (const comando of [
    '!ficha', '!missaomed', '!recargamana', '!rankmedieval',
    '!atacar', '!magia', '!saquear', '!givemed',
    '!lojamedieval', '!lojamed', '!comprar <item>', '!equipar <item>',
    '!desequipar <item>', '!usarpocao <nome>', '!invmed',
  ]) assert.ok(medievalMenu.includes(comando), 'menumediev should include ' + comando);
  assert.doesNotMatch(medievalMenu, /@|marque uma pessoa|marque duas pessoas/iu);
});

test('/menuroubar usa o menu oficial sem repetir comandos em cada equipamento', async () => {
  const roubo = await renderMenu('roubo', () =>
    diversao.handleMenuRoubo(sock, msg, jid, getPrefix));
  assertFormatoOficial(roubo, 'menuroubar');
  assert.match(roubo, /┋✦﹝🎭 LOJA DE\n┋  ROUBO﹞/u);
  assert.ok(roubo.includes('Máscara —'));
  assert.ok(roubo.includes('Chave: `mascara`'));
  assert.ok(roubo.includes('Bônus: +10%'));
  assert.ok(roubo.includes('!buyroubo <chave>'));
  assert.ok(roubo.includes('!equiparroubo <chave>'));
  assert.ok(roubo.includes('!roubar'));
  assert.ok(roubo.includes('!roubarbanco'));
  assert.ok(roubo.includes('!policia'));
  assert.doesNotMatch(roubo, /!buyroubo mascara|!equiparroubo mascara/u);
  assert.doesNotMatch(roubo, /@|marque uma pessoa|marque duas pessoas/iu);
});

test('menu de segurança mantém itens, preços, chaves e comandos', async () => {
  const seguranca = await renderMenu('segurança', () =>
    diversao.handleMenuSec(sock, msg, jid, getPrefix));
  assertFormatoOficial(seguranca, 'menusec');
  assert.ok(seguranca.includes('Cofre Forte —'));
  assert.ok(seguranca.includes('Chave: `cofre`'));
  assert.ok(seguranca.includes('!buysec <chave>'));
  assert.ok(seguranca.includes('!equiparsec <chave>'));
});

test('menus de aniversário e downloads mantêm argumentos e prefixos', async () => {
  const aniversarioMenu = await renderMenu('aniversários', () =>
    aniversario.handleMenuAniversario(sock, msg, jid, getPrefix));
  assertFormatoOficial(aniversarioMenu, 'menuaniversario');
  for (const comando of [
    '!reganiversario <DD/MM/AAAA>',
    '!excluiraniversario',
    '!meuaniversario',
    '!listaniversarios',
    '!sistemaniversario',
  ]) assert.ok(aniversarioMenu.includes(comando), 'menuaniversario should include ' + comando);

  const downloads = await renderMenu('downloads', () =>
    utilidade.handleMenuBaixar(sock, msg, jid, getPrefix));
  assertFormatoOficial(downloads, 'menubaixar');
  for (const comando of [
    '!som <música/artista>', '!play <música/artista>', '!audio <link>',
    '!cortaraudio <segundos>', '!playmp4', '!playdoc',
    '!letramúsica <música/artista>', '!tiktok <link>', '!save <link>',
    '!saverec <link>', '!pinterest <termo>', '!pinterest <link>', '!pinterest2 <link>',
  ]) assert.ok(downloads.includes(comando), 'menubaixar should include ' + comando);

});

test('helpText de futebol mantém os aliases reconhecidos pelo roteador', () => {
  const help = futebol.helpText('!');
  for (const command of [
    'champions', 'premier', 'laliga', 'laligajg', 'bundesliga',
    'bundesligajg', 'seriea', 'serieajg', 'ligue1', 'ligue1jg',
    'portuguesa', 'portuguesajg', 'eredivisie', 'eredivisiejg', 'mundial',
  ]) assert.ok(help.includes(command), 'football help should include ' + command);

  assert.deepEqual(futebol.resolveFootballAlias('!eredivisie', ['!', '.', '/', ',']), {
    code: 'DED', action: 'standings',
  });
  assert.deepEqual(futebol.resolveFootballAlias('!eredivisiejg', ['!', '.', '/', ',']), {
    code: 'DED', action: 'matches',
  });
  assert.deepEqual(futebol.resolveFootballAlias('!mundial', ['!', '.', '/', ',']), {
    code: 'WC', action: 'standings',
  });

  const footballDispatcherSource = fs.readFileSync(
    path.resolve(__dirname, '../../../src/services/tico-router/dispatch/football.js'),
    'utf8'
  );
  const routerSource = require('../../helpers/router-source');
  assert.match(footballDispatcherSource, /matchCmd\(cmdWord, 'campeonato'\)[\s\S]{0,220}handleCompetition/u);
  assert.match(routerSource, /filter\(name => name !== 'cinema'\)/u);
});

test('indices de comandos preservam sintaxe do autorename e retiram descricoes', () => {
  const { compactarLinhasComandos } = require('../../../src/handlers/menus/helpers');
  const linhas = [
    '  \u25b8 !autorename <pacote> / <autor opcional> \u2014 configurar',
    '  \u25b8 !rankppp \u2014 mais PEGO',
    '  \u25b8 !meupainel / !site \u2014 abrir o painel',
    '  \u25b8 !iniciar_votacao \u2014 exemplo',
    '\u2022 Aviso importante.',
  ];
  assert.deepEqual(compactarLinhasComandos(linhas, '!'), [
    '\u25b8 !autorename <pacote> / <autor opcional>',
    '\u25b8 !rankppp',
    '\u25b8 !meupainel',
    '\u25b8 !site',
    '\u25b8 !iniciar_votacao',
    '\u2022 Aviso importante.',
  ]);
  const result = decorarMenuComandos(['MENU EXEMPLO', ...linhas].join('\n'), '', '!');
  assert.match(result, /!autorename <pacote> \/ <autor opcional>/u);
  assert.doesNotMatch(result, /configurar|mais PEGO|abrir o painel/u);
});
test('menu adm consulta bloqueios pelo comando sem argumentos', async () => {
  const menu = await renderMenu('blockcmd', () => grupo.handleMenuAdm(sock,msg,jid,getPrefix));
  assert.ok(menu.split('\n').includes('\u250b\u27e1 !blockcmd'));
  assert.ok(menu.includes('!blockcmd add <comando>'));
  assert.ok(menu.includes('!blockcmd del <comando>'));
  assert.doesNotMatch(menu, /!blockcmd lista/u);
});
