'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const fs = require('node:fs');
const path = require('node:path');

const utilidade = require('../utilidade');
const diversao = require('../diversao');
const grupo = require('../grupo');
const figurinha = require('../figurinha');
const imagem = require('../imagem');
const aniversario = require('../aniversario');
const medieval = require('../medieval');
const futebol = require('../futebol-api');
const menus = require('./index');
const principal = require('./principal');
const { decorarMenuComandos, enviarMenu } = require('./helpers');
const { envolverSocketTico } = require('../diversao/tico-ui');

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

function assertFormatoOficial(text, nome) {
  const linhas = text.split(/\r?\n/u);
  assert.match(linhas[0], /^╭─+ ⋆｡°✧°｡⋆ ─+╮$/u, nome + ' is missing the official header');
  assert.match(linhas[2], /^╰─+ ⋆｡°✧°｡⋆ ─+╯$/u, nome + ' is missing the closing frame');
  assert.ok(stringWidth(linhas[0]) >= stringWidth(linhas[1]) + 8, nome + ' title exceeds its frame');
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]), nome + ' frame edges are not aligned');
  for (let i = 0; i < linhas.length; i += 1) {
    if (!/^╭/u.test(linhas[i])) continue;
    assert.ok(stringWidth(linhas[i]) >= stringWidth(linhas[i + 1] || '') + 8, nome + ' section title exceeds its frame');
    assert.equal(stringWidth(linhas[i]), stringWidth(linhas[i + 2] || ''), nome + ' section frame edges are not aligned');
  }
  assert.ok(text.includes('┋✦'), nome + ' is missing a marked title');
  assert.ok(text.includes('┋⟡') || text.includes('┋•'), nome + ' is missing command or information rows');
  assert.ok(
    linhas.every(linha => linha.startsWith('╭') || linha.startsWith('╰') || linha.startsWith('┋')),
    nome + ' contains a line that breaks the continuous left border'
  );
  assert.doesNotMatch(text, /🔥\s*Tico\s*🔥|╔════════|━━━━━━━━━━━━━━━━/u, nome + ' contains the old Tico header or dividers');
  assert.doesNotMatch(text, /┋⟡ .*\s+[—–]\s+/u, nome + ' contains an individual command description');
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
  assert.ok(menu.includes('┋✦ 🧠 JOGOS & DESAFIOS ✦'));
  assert.ok(menu.includes('┋⟡ !quiz'));
  assert.ok(menu.includes('┋⟡ !cinema'));
  assert.ok(menu.includes('┋⟡ !cinematel'));
  assert.ok(menu.includes('┋• Informação preservada'));
  assert.doesNotMatch(menu, /iniciar um desafio|consultar pontuação/u);
});

test('molduras de menus e secções crescem para títulos longos', () => {
  const menu = decorarMenuComandos([
    '🔐 *CONFIGURAÇÕES AVANÇADAS DE SEGURANÇA*',
    '',
    '*PERMISSÕES E CONTROLES ADMINISTRATIVOS*',
    '  ▸ !permlink <domínio>',
  ].join('\n'));
  const linhas = menu.split(/\r?\n/u);

  for (let i = 0; i < linhas.length; i += 1) {
    if (!linhas[i].startsWith('╭')) continue;
    assert.ok(stringWidth(linhas[i]) >= stringWidth(linhas[i + 1] || '') + 8);
    assert.equal(stringWidth(linhas[i]), stringWidth(linhas[i + 2] || ''));
  }
});

test('menu sem conteúdo não termina com uma linha lateral desnecessária', () => {
  const menu = decorarMenuComandos('', 'MENU VAZIO');
  const linhas = menu.split(/\r?\n/u);
  assert.match(linhas[0], /^╭─+ ⋆｡°✧°｡⋆ ─+╮$/u);
  assert.ok(stringWidth(linhas[0]) >= stringWidth(linhas[1]) + 8);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.ok(menu.includes('┋✦﹝📋 MENU VAZIO﹞'));
  assert.notEqual(menu.trimEnd().split(/\r?\n/u).at(-1), '┋');
});

test('todos os menus textuais ativos utilizam o padrão oficial', async () => {
  const cases = [
    ['principal', () => utilidade.handleMenu(sock, msg, jid, '!menu', getPrefix, 'Tester')],
    ['utilidades', () => utilidade.handleMenuUtil(sock, msg, jid, getPrefix)],
    ['jogos', () => utilidade.handleMenuJogos(sock, msg, jid, getPrefix)],
    ['downloads', () => utilidade.handleMenuBaixar(sock, msg, jid, getPrefix)],
    ['casal', () => utilidade.handleMenuRelacionamento(sock, msg, jid, getPrefix)],
    ['filhos', () => utilidade.handleMenuFilho(sock, msg, jid, getPrefix)],
    ['administração', () => grupo.handleMenuAdm(sock, msg, jid, getPrefix)],
    ['Tico VIP', () => menus.handleMenuVip(sock, msg, jid, getPrefix)],
    ['figurinhas', () => figurinha.handleMenuFig(sock, msg, jid, getPrefix)],
    ['efeitos', () => imagem.handleMenuEfeitos(sock, msg, jid, '!')],
    ['aniversários', () => aniversario.handleMenuAniversario(sock, msg, jid, getPrefix)],
    ['futebol', () => futebol.handleFutebol(sock, msg, jid, getPrefix())],
    ['Prata', () => diversao.handleMenuPrata(sock, msg, jid, getPrefix)],
    ['personagens', () => diversao.handleMenuPet(sock, msg, jid, getPrefix)],
    ['PPP', () => menus.handleMenuPPP(sock, msg, jid, getPrefix)],
    ['menu medieval', () => medieval.handleMenuMedieval(sock, msg, jid, getPrefix)],
    ['marketplace', () => diversao.handleMenuMarket(sock, msg, jid, getPrefix)],
    ['empregos', () => diversao.handleMenuWork(sock, msg, jid, getPrefix)],
    ['brincadeiras', () => diversao.handleBrincadeiras(sock, msg, jid, getPrefix)],
    ['roubo', () => diversao.handleMenuRoubo(sock, msg, jid, getPrefix)],
    ['segurança', () => diversao.handleMenuSec(sock, msg, jid, getPrefix)],
  ];

  for (const [name, action] of cases) {
    assertFormatoOficial(await renderMenu(name, action), name);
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
    ['principal', () => utilidade.handleMenu(sockDecorado, msg, jid, '!menu', getPrefix, 'Tester')],
    ['utilidades', () => utilidade.handleMenuUtil(sockDecorado, msg, jid, getPrefix)],
    ['jogos', () => utilidade.handleMenuJogos(sockDecorado, msg, jid, getPrefix)],
    ['downloads', () => utilidade.handleMenuBaixar(sockDecorado, msg, jid, getPrefix)],
    ['casal', () => utilidade.handleMenuRelacionamento(sockDecorado, msg, jid, getPrefix)],
    ['filhos', () => utilidade.handleMenuFilho(sockDecorado, msg, jid, getPrefix)],
    ['administração', () => grupo.handleMenuAdm(sockDecorado, msg, jid, getPrefix)],
    ['Tico VIP', () => menus.handleMenuVip(sockDecorado, msg, jid, getPrefix)],
    ['figurinhas', () => figurinha.handleMenuFig(sockDecorado, msg, jid, getPrefix)],
    ['efeitos', () => imagem.handleMenuEfeitos(sockDecorado, msg, jid, '!')],
    ['aniversários', () => aniversario.handleMenuAniversario(sockDecorado, msg, jid, getPrefix)],
    ['futebol', () => futebol.handleFutebol(sockDecorado, msg, jid, getPrefix())],
    ['Prata', () => diversao.handleMenuPrata(sockDecorado, msg, jid, getPrefix)],
    ['personagens', () => diversao.handleMenuPet(sockDecorado, msg, jid, getPrefix)],
    ['PPP', () => menus.handleMenuPPP(sockDecorado, msg, jid, getPrefix)],
    ['menu medieval', () => medieval.handleMenuMedieval(sockDecorado, msg, jid, getPrefix)],
    ['marketplace', () => diversao.handleMenuMarket(sockDecorado, msg, jid, getPrefix)],
    ['empregos', () => diversao.handleMenuWork(sockDecorado, msg, jid, getPrefix)],
    ['brincadeiras', () => diversao.handleBrincadeiras(sockDecorado, msg, jid, getPrefix)],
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
  for (const texto of textos) {
    assert.doesNotMatch(texto, /┋✦ ⋆｡°✧°｡⋆ ✦/u);
    assert.ok(texto.trim().length > 40);
  }
});

test('/menu tradicional usa o novo desenho e respeita o prefixo do grupo', async () => {
  const menu = await renderMenu('principal', () =>
    utilidade.handleMenu(sock, msg, jid, '#menu', () => '#', 'Tester'));
  const linhas = menu.split(/\r?\n/u);
  assert.match(linhas[0], /^╭─+ ⋆｡°✧°｡⋆ ─+╮$/u);
  assert.ok(stringWidth(linhas[0]) >= stringWidth(linhas[1]) + 8);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.ok(menu.includes('┋✦﹝🌺 MENU PRINCIPAL﹞'));
  assert.ok(menu.includes('┋✦ 🎨 FIGURINHAS & EFEITOS ✦'));
  assert.ok(menu.includes('┋✦ 🛡️ ADMINISTRAÇÃO ✦'));
  assert.ok(menu.includes('┋✦ ⚽ FUTEBOL ✦'));
  assert.ok(menu.includes('┋⟡ #menujogos'));
  assert.ok(menu.includes('┋⟡ #menufutebol'));
  assert.ok(menu.includes('┋⟡ #level on'));
  assert.ok(menu.includes('┋⟡ #level off'));
  assert.doesNotMatch(menu, /┋⟡ !menujogos|┏━━〔| — /u);
});

test('/menuadm contém categorias e comandos sem cabeçalho ou explicações antigas', async () => {
  const menu = await renderMenu('administração', () =>
    grupo.handleMenuAdm(sock, msg, jid, getPrefix));
  assertFormatoOficial(menu, 'menuadm');
  for (const comando of [
    '!listamembros', '!listaadm', '!promover @pessoa', '!promover @all',
    '!aceitar [qtd]', '!recusar [qtd]', '!limparwarns', '!grupoinfo',
    '!bvpadrao', '!backupvip', '!fixargrupo', '!enquete', '!rankprata',
    '!atividade', '!rankmsg', '!atvverificar',
    '!atividade on', '!atividade off', '!atvmeta 100',
    '!atvpendente', '!remover', '!manter',
  ]) assert.ok(menu.includes(comando), 'menuadm should include ' + comando);
  assert.doesNotMatch(menu, /atividade pendente|atividade meta|atividade verificar/u);
  assert.doesNotMatch(menu, /DICAS DE USO|PERMISSÕES|CENTRAL DE ADMINISTRAÇÃO|listar participantes do grupo/u);
});

test('/menucasal apresenta comandos, variantes e aliases sem descrições', async () => {
  const menu = await renderMenu('casal', () =>
    utilidade.handleMenuRelacionamento(sock, msg, jid, getPrefix));
  assertFormatoOficial(menu, 'menucasal');
  for (const comando of [
    '!namorar @pessoa', '!casar @pessoa', '!abraço @pessoa', '!abraco @pessoa',
    '!cinema', '!cinematel', '!status', '!aniversariocasal', '!xpdobro',
    '!rankcasais', '!duelodecasais @pessoa', '!lojacasal',
  ]) assert.ok(menu.includes(comando), 'menucasal should include ' + comando);

  const routerSource = fs.readFileSync(path.resolve(__dirname, '../../router.js'), 'utf8');
  assert.match(routerSource, /matchCmd\(cmdWord, 'abraco'\)[\s\S]{0,180}handleAbraco/u);
  assert.match(routerSource, /matchCmd\(cmdWord, 'status'\)[\s\S]{0,180}handleStatus/u);
  assert.doesNotMatch(routerSource, /matchCmd\(cmdWord, 'statu'\)/u);
});

test('/menufilho mantém os parâmetros de adoção e renomeação', async () => {
  const menu = await renderMenu('filhos', () =>
    utilidade.handleMenuFilho(sock, msg, jid, () => '.'));
  assertFormatoOficial(menu, 'menufilho');
  for (const comando of [
    '.tentarfilho', '.adotarfilho [nome]', '.adotarfilho @pessoa',
    '.adotarfilho aceitar', '.adotarfilho recusar', '.adotarfilho cancelar',
    '.filho', '.cuidarfilho', '.remediofil', '.renomearfilho <nome>',
    '.renomearfilho <número> <nome>',
  ]) assert.ok(menu.includes(comando), 'menufilho should include ' + comando);
  assert.doesNotMatch(menu, /COMO FUNCIONA|escolha o número|ATRIBUTOS/u);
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
    '!s', '!f', '!roubarfig', '!renomearfig', '!renamefig <descrição>',
    '!attp', '!attp2', '!attp3', '!brat <texto>', '!figtexto <texto>',
    '!qc <texto>', '!qc2 <texto>', '!emojimix <emoji+emoji>', '!emoji <emoji>',
    '!gif', '!desfig', '!toimg', '!togif', '!sa', '!saudio', '!splay <som>',
    '!cortaraudio <segundos>', '!estourar', '!fig <tema>', '!figemoji',
    '!figroblox', '!figmeme', '!figcoreana', '!figraiva',
    '!figengracada', '!figdesenho', '!pesquisafig',
  ]) assert.ok(menu.includes(comando), 'menufig should include ' + comando);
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

test('/menuwork mostra apenas comandos e parâmetros, sem descrições individuais', async () => {
  const menu = await renderMenu('empregos', () =>
    diversao.handleMenuWork(sock, msg, jid, () => '#'));
  assertFormatoOficial(menu, 'menuwork');
  assert.ok(menu.includes('#procuraremprego'));
  assert.ok(menu.includes('#buscaemprego'));
  assert.ok(menu.includes('#escolheremprego'));
  assert.ok(menu.includes('#trabalhar'));
  assert.ok(menu.includes('#work'));
  assert.doesNotMatch(menu, /08h às 23h|40 minutos|AVISOS DO TICO/u);
});

test('menus de economia e jogos preservam os comandos centrais e opções', async () => {
  const prata = await renderMenu('Prata', () =>
    diversao.handleMenuPrata(sock, msg, jid, getPrefix));
  assertFormatoOficial(prata, 'menuprata');
  for (const comando of [
    '!prata', '!gold', '!real', '!reais', '!pix @pessoa <valor>',
    '!pixmulti', '!pixtodos', '!doarprata', '!garimpar', '!minerar',
    '!explorar', '!pesquisar', '!emprestimo <valor>', '!divida',
    '!historicobanco', '!pescar', '!rankingpesca',
  ]) assert.ok(prata.includes(comando), 'menuprata should include ' + comando);

  const jogos = await renderMenu('jogos', () =>
    utilidade.handleMenuJogos(sock, msg, jid, getPrefix));
  assertFormatoOficial(jogos, 'menujogos');
  for (const comando of [
    '!quizhelp', '!quizfut', '!quizfutebol', '!quiztiktok', '!quizmoda',
    '!forca', '!letra <letra>', '!chutar <palavra>', '!adivinha',
    '!velha @pessoa', '!jogar <1-9>', '!numero [facil/normal/dificil]',
    '!numero dica', '!numero status', '!numero desistir', '!pescar',
    '!menufutebol',
  ]) assert.ok(jogos.includes(comando), 'menujogos should include ' + comando);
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

  const pet = await renderMenu('pets', () =>
    diversao.handleMenuPet(sock, msg, jid, getPrefix));
  for (const comando of [
    '!capturapet [esfera]', '!colecaopet', '!catalogopet', '!verpet <número>',
    '!buscarpet <nome>', '!ativarpet <número>', '!enviartreino <número>',
    '!treinoativo', '!resgatartreino', '!desafiapet @pessoa',
    '!corridapet @pessoa', '!rankpet', '!statuspet', '!lojapet',
    '!equiparpet <item>', '!desequiparpet <item>', '!pet on',
  ]) assert.ok(pet.includes(comando), 'menupet should include ' + comando);

  const medievalMenu = await renderMenu('medieval', () =>
    medieval.handleMenuMedieval(sock, msg, jid, getPrefix));
  for (const comando of [
    '!ficha', '!missaomed', '!recargamana', '!rankmedieval',
    '!atacar @pessoa', '!magia @pessoa', '!saquear @pessoa',
    '!lojamedieval', '!lojamed', '!comprar <item>', '!equipar <item>',
    '!desequipar <item>', '!usarpocao <nome>', '!invmed',
  ]) assert.ok(medievalMenu.includes(comando), 'menumediev should include ' + comando);
});

test('menus de roubo e segurança mantêm itens, preços, chaves e comandos', async () => {
  const roubo = await renderMenu('roubo', () =>
    diversao.handleMenuRoubo(sock, msg, jid, getPrefix));
  assertFormatoOficial(roubo, 'menuroubar');
  assert.ok(roubo.includes('Máscara —'));
  assert.ok(roubo.includes('Chave: mascara'));
  assert.ok(roubo.includes('!buyroubo <chave>'));
  assert.ok(roubo.includes('!equiparroubo <chave>'));
  assert.ok(roubo.includes('!policia @ladrão'));

  const seguranca = await renderMenu('segurança', () =>
    diversao.handleMenuSec(sock, msg, jid, getPrefix));
  assertFormatoOficial(seguranca, 'menusec');
  assert.ok(seguranca.includes('Cofre Forte —'));
  assert.ok(seguranca.includes('Chave: cofre'));
  assert.ok(seguranca.includes('!buysec <chave>'));
  assert.ok(seguranca.includes('!equiparsec <chave>'));
});

test('menus de aniversário, downloads e PPP mantêm argumentos e prefixos', async () => {
  const aniversarioMenu = await renderMenu('aniversários', () =>
    aniversario.handleMenuAniversario(sock, msg, jid, getPrefix));
  assert.ok(aniversarioMenu.includes('!reganiversario <DD/MM/AAAA>'));
  assert.ok(aniversarioMenu.includes('!excluiraniversario'));
  assert.ok(aniversarioMenu.includes('!sistemaniversario'));

  const downloads = await renderMenu('downloads', () =>
    utilidade.handleMenuBaixar(sock, msg, jid, getPrefix));
  assertFormatoOficial(downloads, 'menubaixar');
  for (const comando of [
    '!som <música/artista>', '!play <música/artista>', '!audio <link>',
    '!cortaraudio <segundos>', '!playmp4', '!playdoc',
    '!letramúsica <música/artista>', '!tiktok <link>', '!save <link>',
    '!saverec <link>', '!pinterest <link>', '!pinterest2 <link>',
  ]) assert.ok(downloads.includes(comando), 'menubaixar should include ' + comando);

  const ppp = await renderMenu('PPP', () =>
    menus.handleMenuPPP(sock, msg, jid, getPrefix));
  assertFormatoOficial(ppp, 'menuppp');
  for (const comando of [
    '!regppp <idade> [apelido]', '!nomeppp <nome>', '!sexoppp <orientação>',
    '!interesseppp <gênero>', '!ppp', '!pego <ID>', '!penso <ID>',
    '!passo <ID>', '!verppp <ID>', '!mepegam', '!matchs', '!rankppp',
    '!rankpasso', '!rankpenso', '!denunciar <ID> <motivo>',
  ]) assert.ok(ppp.includes(comando), 'menuppp should include ' + comando);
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

  const routerSource = fs.readFileSync(path.resolve(__dirname, '../../router.js'), 'utf8');
  assert.match(routerSource, /matchCmd\(cmdWord, 'campeonato'\).*handleCompetition/u);
  assert.match(routerSource, /filter\(name => name !== 'cinema'\)/u);
});
