'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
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
const { decorarMenuTico } = require('./helpers');

test('o cartão dos menus segue a identidade visual das perguntas do /quiz', () => {
  const menu = decorarMenuTico([
    '╔══════════════════════╗',
    '       🔥 Tico 🔥',
    '╚══════════════════════╝',
    '',
    '🎮 *MENU EXEMPLO*',
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    '',
    '🧠 *JOGOS & DESAFIOS*',
    '  ▸ !quiz — iniciar um desafio',
    '',
    '💰 *RECOMPENSAS*',
    '  ▸ !pontos — consultar pontuação',
  ].join('\n'));

  assert.ok(menu.startsWith('╔══════════════════════╗\n       🔥 Tico 🔥\n╚══════════════════════╝'));
  assert.ok(menu.includes('🎮 *MENU EXEMPLO*'));
  assert.ok(menu.includes('🧠 *JOGOS & DESAFIOS*'));
  assert.ok(menu.includes('💰 *RECOMPENSAS*'));
  assert.doesNotMatch(menu, /╰━━━━━━━━.*TICO BOT.*╯/u);
  assert.notEqual(menu.trimEnd().split(/\r?\n/u).at(-1), '━━━━━━━━━━━━━━━━━━━━━━━━');
  assert.ok(!menu.includes('┏━━〔') && !menu.includes('┃ '));
});

test('menu sem conteúdo não termina com um divisor decorativo', () => {
  const menu = decorarMenuTico('', 'MENU VAZIO');
  assert.notEqual(menu.trimEnd().split(/\r?\n/u).at(-1), '━━━━━━━━━━━━━━━━━━━━━━━━');
  assert.doesNotMatch(menu, /╰━━━━━━━━.*TICO BOT.*╯/u);
});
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
  assert.ok(text.trim().length > 50, name + ' rendered an empty menu');
  assert.doesNotMatch(text, /\bundefined\b/, name + ' contains an undefined value');
  return text;
}

test('all active Tico menus render with a configured prefix and no missing values', async () => {
  const cases = [
    ['principal', () => utilidade.handleMenu(sock, msg, jid, '!menu', getPrefix, 'Tester')],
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
    ['ajuda Prata', () => diversao.handleSistemaPrata(sock, msg, jid, getPrefix)],
    ['personagens', () => diversao.handleMenuPet(sock, msg, jid, getPrefix)],
    ['PPP', () => menus.handleMenuPPP(sock, msg, jid, getPrefix)],
    ['ajuda personagens', () => diversao.handleSistemaPet(sock, msg, jid, getPrefix)],
    ['menu medieval', () => medieval.handleMenuMedieval(sock, msg, jid, getPrefix)],
    ['ajuda medieval', () => diversao.handleSistemaMedieval(sock, msg, jid, getPrefix)],
    ['marketplace', () => diversao.handleMenuMarket(sock, msg, jid, getPrefix)],
    ['empregos', () => diversao.handleMenuWork(sock, msg, jid, getPrefix)],
    ['brincadeiras', () => diversao.handleBrincadeiras(sock, msg, jid, getPrefix)],
    ['roubo', () => diversao.handleMenuRoubo(sock, msg, jid, getPrefix)],
    ['segurança', () => diversao.handleMenuSec(sock, msg, jid, getPrefix)],
  ];

  for (const [name, action] of cases) {
    const menu = await renderMenu(name, action);
    if (name === 'PPP') {
      assert.match(menu, /^🔥 \*TICO\*\n━━━━━━━━━━━━/u, 'PPP should use its compact mobile header');
      assert.match(menu, /💘 \*PPP — MENU\*/u, 'PPP should show the central menu title');
      assert.doesNotMatch(menu, /━━━━━━━━━━━━━━━━━━━━━━━━/u, 'PPP should use compact dividers');
    } else {
      assert.match(menu, /^╔══════════════════════╗/u, name + ' is missing the Tico header');
      assert.match(menu, /━━━━━━━━━━━━━━━━━━━━━━━━/u, name + ' is missing the quiz-style divider');
      assert.notEqual(menu.trimEnd().split(/\r?\n/u).at(-1), '━━━━━━━━━━━━━━━━━━━━━━━━', name + ' ends with a decorative divider');
    }
    assert.doesNotMatch(menu, /┏━━〔|┃ /u, name + ' still uses the old boxed sections');
    assert.doesNotMatch(menu, /╰━━━━━━━━.*TICO BOT.*╯/u, name + ' still has the old Tico footer');
  }
});

test('/menuwork usa o cartão oficial do Tico, respeita o prefixo e explica as regras', async () => {
  const menu = await renderMenu('empregos', () =>
    diversao.handleMenuWork(sock, msg, jid, () => '#'));

  assert.ok(menu.startsWith('╔══════════════════════╗\n       🔥 Tico 🔥\n╚══════════════════════╝'));
  assert.match(menu, /#procuraremprego/);
  assert.match(menu, /#trabalhar/);
  assert.match(menu, /08h às 23h/);
  assert.match(menu, /40 minutos/);
  assert.match(menu, /30 minutos/);
  assert.match(menu, /AVISOS DO TICO/);
});

test('/menucasal nao exibe aviso de prefixo fixo', async () => {
  const menu = await renderMenu('casal', () =>
    utilidade.handleMenuRelacionamento(sock, msg, jid, () => '.'));

  assert.match(menu, /\.namorar @pessoa/);
  assert.doesNotMatch(menu, /Use sempre o prefixo configurado neste grupo/);
});

test('/menucasal anuncia /status e nao anuncia mais /statu', async () => {
  const menu = await renderMenu('casal', () =>
    utilidade.handleMenuRelacionamento(sock, msg, jid, getPrefix));

  assert.match(menu, /\!status — ver status e nível do casal/);
  assert.doesNotMatch(menu, /\!statu\b/);

  const routerSource = fs.readFileSync(path.resolve(__dirname, '../../router.js'), 'utf8');
  assert.match(routerSource, /matchCmd\(cmdWord, 'status'\)[\s\S]{0,180}handleStatus/);
  assert.doesNotMatch(routerSource, /matchCmd\(cmdWord, 'statu'\)/);
});

test('/menucasal apresenta /abraço e o router aceita as duas grafias', async () => {
  const menu = await renderMenu('casal', () =>
    utilidade.handleMenuRelacionamento(sock, msg, jid, getPrefix));

  assert.match(menu, /!abraço @pessoa — dar um abraço/);
  assert.match(menu, /aceita também: !abraco/);

  const routerSource = fs.readFileSync(path.resolve(__dirname, '../../router.js'), 'utf8');
  assert.match(
    routerSource,
    /matchCmd\(cmdWord, 'abraco'\)\s*\|\|\s*matchCmd\(cmdWord, 'abraço'\)[\s\S]{0,180}handleAbraco/
  );
});
test('/menucasal mostra aniversario sem underline e documenta as regras do XP Dobro', async () => {
  const menu = await renderMenu('casal', () =>
    utilidade.handleMenuRelacionamento(sock, msg, jid, getPrefix));

  assert.match(menu, /!aniversariocasal — conferir a data do relacionamento/);
  assert.doesNotMatch(menu, /!aniversario_casal/);
  assert.match(menu, /!xpdobro — 200 Pratas: dobra o XP dos carinhos e surpresas por 1h/);
  assert.match(menu, /vale para os dois; não acumula/);
});
test('/menufilho nao exibe aviso de prefixo fixo', async () => {
  const menu = await renderMenu('filhos', () =>
    utilidade.handleMenuFilho(sock, msg, jid, () => '.'));

  assert.match(menu, /\.tentarfilho/);
  assert.ok(menu.includes('.adotarfilho @pessoa — propor a adoção de alguém do grupo'));
  assert.match(menu, /A pessoa marcada também precisa aceitar/);
  assert.match(menu, /adotarfilho aceitar — aprovar o pedido ou aceitar um convite/);
  assert.match(menu, /adotarfilho recusar — recusar o pedido ou o convite/);
  assert.match(menu, /adotarfilho cancelar — cancelar um pedido iniciado por você/);
  assert.doesNotMatch(menu, /código/i);
  assert.match(menu, /🔥 Tico 🔥/);
  assert.doesNotMatch(menu, /Use o prefixo configurado neste grupo/);
});

test('admin menu documents approval and rejection of group join requests', async () => {
  const menu = await renderMenu('administração', () =>
    grupo.handleMenuAdm(sock, msg, jid, getPrefix));

  assert.match(menu, /!aceitar \[qtd\] — aceitar pedidos \(sem qtd: todos\)/);
  assert.match(menu, /!recusar \[qtd\] — recusar pedidos \(sem qtd: todos\)/);
  assert.match(menu, /Tico Bot também precisa ser administrador/);
  assert.match(menu, /🔥 Tico 🔥/);
  assert.match(menu, /CENTRAL DE ADMINISTRAÇÃO/);
  assert.match(menu, /DICAS DE USO/);
  assert.match(menu, /PERMISSÕES/);
  assert.match(menu, /menuvip — ver benefícios, requisitos e instruções do VIP/);
  assert.match(menu, /Backup e restauração exigem VIP ativo e administrador do grupo/);

  const routerPath = path.resolve(__dirname, '../../router.js');
  const routerSource = fs.readFileSync(routerPath, 'utf8');
  assert.match(routerSource, /grupoHandler\.handleAceitar\(sock, msg, content, jid\)/);
  assert.match(routerSource, /grupoHandler\.handleRecusar\(sock, msg, content, jid\)/);
});


test('menuvip documents working VIP commands, permissions and feature limits', async () => {
  const menu = await renderMenu('Tico VIP', () =>
    menus.handleMenuVip(sock, msg, jid, () => '#'));

  assert.match(menu, /#backupvip — cria imediatamente um backup manual das configurações atuais do grupo/);
  assert.match(menu, /#restaurarvip — aplica o backup mais recente; antes, salva as configurações atuais como cópia de segurança/);
  assert.match(menu, /#suportevip <mensagem> — abre um chamado de atendimento prioritário/);
  assert.match(menu, /só pode haver um chamado aberto por vez/);
  assert.match(menu, /até 5 cópias recentes por grupo/);
  assert.match(menu, /após até 3 pedidos VIP seguidos/);
  assert.match(menu, /#vipchamados/);
  assert.match(menu, /#vipresolver CODIGO/);
  assert.match(menu, /somente no privado do responsável autorizado/);
  assert.doesNotMatch(menu, /Use o prefixo configurado neste grupo/);

  const routerSource = fs.readFileSync(path.resolve(__dirname, '../../router.js'), 'utf8');
  assert.match(routerSource, /matchCmd\(cmdWord, 'menuvip'\)[\s\S]{0,120}menuHandler\.handleMenuVip/);
});

test('sticker menu lists the sound-sticker commands and explains their duration limits', async () => {
  const menu = await renderMenu('figurinhas', () =>
    figurinha.handleMenuFig(sock, msg, jid, getPrefix));
  assert.match(menu, /▸ !desfig — sticker → imagem\/vídeo/);
  assert.match(menu, /▸ !sa — vídeo \+ som → figurinha sonora \(até 9s; acelera acima disso\)/);
  assert.match(menu, /▸ !saudio — imagem\/vídeo e áudio em qualquer ordem \(corta áudio longo para 10s; vídeo até 20s\)/);
  assert.match(menu, /▸ !splay <som> — responde a figurinha\/imagem\/vídeo\/GIF e pesquisa áudio no YouTube \(10s\)/);
  assert.match(menu, /▸ !cortaraudio <segundos> — corta o áudio respondido/);
});

test('sticker menu documents all ATTP styles without a text placeholder', async () => {
  const menu = await renderMenu('figurinhas', () =>
    figurinha.handleMenuFig(sock, msg, jid, getPrefix));
  assert.match(menu, /▸ !attp — texto animado/);
  assert.match(menu, /▸ !attp2 — texto animado v2/);
  assert.match(menu, /▸ !attp3 — texto animado colorido/);
  assert.doesNotMatch(menu, /!attp(?:2|3)? _\(texto\)_/i);
});

test('main and category menus include key working commands', async () => {
  const main = await renderMenu('principal', () =>
    utilidade.handleMenu(sock, msg, jid, '!menu', getPrefix, 'Tester'));
  assert.match(main, /menujogos/);
  assert.match(main, /menubaixar/);
  assert.match(main, /desfig — transformar figurinha em imagem\/vídeo/);
  assert.match(main, /sa \/ !saudio \/ !splay — figurinhas sonoras \(veja o menufig\)/);
  assert.match(main, /menufutebol/);
  assert.doesNotMatch(main, /Use o prefixo configurado neste grupo/);
  assert.match(main, /╔══════════════════════╗/);
  assert.match(main, /━━━━━━━━━━━━━━━━━━━━━━━━/);
  assert.match(main, /  ▸ !menufutebol/);
  assert.match(main, /  ▸ !level on \/ !level off — ativar\/desativar níveis \(admins\)/);
  assert.match(main, /  ▸ !meupainel/);
  assert.match(main, /  ▸ !menuvip — benefícios, funcionamento e comandos do Tico VIP/);
  assert.match(main, /  ▸ !bot — informações do bot/);

  const hashPrefixMenu = await renderMenu('principal with alternate prefix', () =>
    utilidade.handleMenu(sock, msg, jid, '#menu', () => '#', 'Tester'));
  assert.match(hashPrefixMenu, /  ▸ #menujogos/);
  assert.doesNotMatch(hashPrefixMenu, /  ▸ !menujogos/);

  const utility = await renderMenu('utilidades', () =>
    utilidade.handleMenuUtil(sock, msg, jid, getPrefix));
  assert.match(utility, /recuperar/);
  assert.match(utility, /resetsenha/);
  assert.match(utility, /!level on — ativar XP e níveis \(admins\)/);
  assert.match(utility, /!level off — desativar XP e níveis \(admins\)/);
  assert.match(utility, /!bot — tempo ativo, comandos executados e versão/);
  assert.match(utility, /!moedas — cotações do dólar, euro e criptomoedas/);

  const games = await renderMenu('jogos', () =>
    utilidade.handleMenuJogos(sock, msg, jid, getPrefix));
  for (const command of ['quizhelp', 'quizfut', 'quizfutebol', 'quiztiktok', 'quizmoda', 'forca', 'pescar', 'garimpar', 'minerar', 'minerios', 'eredivisie', 'mundial', 'campeonatozoeira']) {
    assert.ok(games.includes(command), 'menujogos should include ' + command);
  }
  assert.match(games, /!garimpar \/ !minerar — obter minérios/);
  assert.match(games, /quiz — quiz geral com dificuldade sorteada automaticamente/);
  assert.match(games, /quatro alternativas: A, B, C e D/);
  assert.match(games, /Responda com a letra da alternativa/);
  assert.doesNotMatch(games, /quiz fácil|quizfut difícil|quizmat fácil/);
  assert.match(games, /Limite: 30 quizzes por jogador a cada 30 minutos/);
  assert.match(games, /quiztiktok — trends, memes e casos de famosos \(150 perguntas\)/);
  assert.match(games, /quizmoda — história, marcas, estilos e tecidos \(150 perguntas\)/);
  assert.match(games, /Cada acerto: \+450 Pratas e \+10 pontos/);
  assert.match(games, /3 acertos = \+500 Pratas extras/);
  assert.match(games, /Top 3 diário: 18h30 no primeiro grupo; \+40 min por grupo/);

  const downloads = await renderMenu('downloads', () =>
    utilidade.handleMenuBaixar(sock, msg, jid, getPrefix));
  assert.doesNotMatch(downloads, /mediafire/i);
  assert.doesNotMatch(downloads, /googledriver/i);
  assert.doesNotMatch(downloads, /DOCX\/XLSX\/PPTX/);
  assert.match(downloads, /!som <música\/artista>/);
  assert.match(downloads, /!audio <link>/);
  assert.match(downloads, /!cortaraudio <segundos>/);
  assert.match(downloads, /!playmp4/);
  assert.match(downloads, /!playdoc/);
  assert.match(downloads, /até 10 minutos/);
  assert.match(downloads, /primeiros 10 segundos/);
  assert.match(downloads, /publicação de fotos do TikTok/);
  assert.match(downloads, /!pinterest2/);
  assert.match(downloads, /!letram\u00fasica <m\u00fasica\/artista>/);
  assert.match(downloads, /!letramusica \/ !letramsc/);

  const family = await renderMenu('filhos', () =>
    utilidade.handleMenuFilho(sock, msg, jid, getPrefix));
  assert.ok(family.includes('adotarfilho [nome] — adotar uma criança fictícia'));
  assert.ok(family.includes('adotarfilho @pessoa — propor a adoção de alguém do grupo'));
  assert.ok(family.includes('o casal precisa aprovar o pedido'));
  assert.ok(family.includes('A pessoa marcada também precisa aceitar'));
  assert.ok(family.includes('até *15 minutos*'));
  assert.ok(family.includes('a cada *6 horas*'));
  assert.ok(family.includes('a cada *20 horas*'));
  assert.ok(family.includes('após *24 horas*'));
  assert.match(family, /renomearfilho/);

  const familyAlternatePrefix = await renderMenu('filhos with alternate prefix', () =>
    utilidade.handleMenuFilho(sock, msg, jid, () => '#'));
  assert.match(familyAlternatePrefix, /#tentarfilho/);
  assert.doesNotMatch(familyAlternatePrefix, /!tentarfilho/);

  const admin = await renderMenu('administração', () =>
    grupo.handleMenuAdm(sock, msg, jid, getPrefix));
  assert.match(admin, /fixarinfo/);
  assert.match(admin, /limparwarns/);

  const prata = await renderMenu('Prata', () =>
    diversao.handleMenuPrata(sock, msg, jid, getPrefix));
  assert.match(prata, /doarprata/);
  assert.match(prata, /rankingpesca/);
  assert.match(prata, /!prata/);
  assert.match(prata, /!rankprata/);
  assert.match(prata, /!garimpar \/ !minerar — garimpar recursos/);
  assert.match(prata, /!minerios — catálogo, raridades, valores e probabilidades/);

  const effects = await renderMenu('efeitos', () =>
    imagem.handleMenuEfeitos(sock, msg, jid, '!'));
  assert.match(effects, /cinemaimg/);
  assert.match(effects, /Apenas imagens suportam/);
  assert.doesNotMatch(effects, /!cinema — Widescreen/);
});

test('the robbery menu does not duplicate bank tools and includes the police command', async () => {
  const text = await renderMenu('roubo', () =>
    diversao.handleMenuRoubo(sock, msg, jid, getPrefix));
  assert.equal((text.match(/FERRAMENTAS PARA ASSALTO A BANCO/g) || []).length, 1);
  assert.match(text, /policia @ladrão/);
  assert.match(text, /buyroubo/);
});

test('international football help lists the same aliases supported by the router', () => {
  const help = futebol.helpText('!');
  for (const command of ['champions', 'premier', 'laliga', 'bundesliga', 'seriea', 'ligue1', 'portuguesa', 'eredivisie', 'mundial']) {
    assert.ok(help.includes(command), 'football help should include ' + command);
  }
  assert.deepEqual(futebol.resolveFootballAlias('!eredivisie', ['!', '.', '/', ',']), {
    code: 'DED',
    action: 'standings',
  });
  assert.deepEqual(futebol.resolveFootballAlias('!eredivisiejg', ['!', '.', '/', ',']), {
    code: 'DED',
    action: 'matches',
  });
  assert.deepEqual(futebol.resolveFootballAlias('!mundial', ['!', '.', '/', ',']), {
    code: 'WC',
    action: 'standings',
  });

  const routerPath = path.resolve(__dirname, '../../router.js');
  const routerSource = fs.readFileSync(routerPath, 'utf8');
  assert.match(routerSource, /handleLevelToggle\(sock, msg, jid, levelArgs, isAdminLevel\)/);
  assert.match(routerSource, /matchCmdStart\(cmd, 'campeonatozoeira'\)/);
  assert.match(routerSource, /matchCmd\(cmdWord, 'campeonato'\).*handleCompetition/);
  assert.match(routerSource, /filter\(name => name !== 'cinema'\)/);
});