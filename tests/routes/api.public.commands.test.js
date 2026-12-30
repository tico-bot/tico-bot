'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const express = require('express');
const { getPublicCommandCatalog, serializePublicCommandCatalog, countPublicCommands, getPublicCommandCounts, getTotalCommands } =
  require('../../src/services/tico-commands/public-catalog');
const { createPublicCommandsRouter } = require('../../src/routes/api.public.commands');
const { CATEGORIAS, COMMANDS_SITE_URL } = require('../../src/config/tico-menu-categories');
const { isFreeGroupCommandAllowed } = require('../../src/services/tico-group-access-policy');
const root = path.resolve(__dirname, '../..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

function quoted(source) {
  return [...source.matchAll(/['"]([\p{L}\p{N}_-]+)['"]/gu)].map(match => match[1]);
}

// Inventory strictly examines known dispatch declarations and structured maps.
// Does not load router, handlers or WhatsApp/MongoDB in order to validate names.
function declaredCommands() {
  const names = new Set();
  const dispatch = 'src/services/tico-router/dispatch';
  const files = ['src/router.js', ...fs.readdirSync(path.join(root, dispatch)).filter(name => name.endsWith('.js')).map(name => dispatch + '/' + name)];
  for (const file of files) {
    const source = read(file);
    for (const match of source.matchAll(/\b(?:matchCmd(?:Start)?|matchPrefixCmd)\([^,\n]+,\s*['"]([^'"]+)['"]/g)) {
      names.add(match[1].trim().split(/\s+/)[0]);
    }
    for (const match of source.matchAll(/\bcase\s*['"]([^'"]+)['"]\s*:/g)) names.add(match[1]);
    for (const match of source.matchAll(/\[((?:\s*['"][\p{L}\p{N}_-]+['"]\s*,?)+)\]\.(?:some|find)\(\(name\)\s*=>\s*matchCmd\(cmdWord,\s*name\)\)/gu)) {
      quoted(match[1]).forEach(name => names.add(name));
    }
  }
  const billing = read('src/handlers/financeiro/cobranca/config.js');
  require('../../src/handlers/financeiro/cobranca/config').USER_COMMANDS.forEach(name => names.add(name));
  const ownerOnly = new Set(quoted(billing.match(/const ADMIN_COMMANDS = new Set\((\[[\s\S]*?\])\);/)[1]));
  const community = require('../../src/config/tico-vip-comunidade').TICO_VIP_COMUNIDADE_COMMANDS;
  for (const section of Object.values(community)) Object.values(section).forEach(name => names.add(name));
  ownerOnly.add(community.community.registerNumber);
  ownerOnly.add(community.bot.reset);
  const contentFilters = read('src/services/tico-security/message-filter-moderation.js');
  for (const match of contentFilters.matchAll(/\{\s*command:\s*'([\w-]+)'/g)) names.add(match[1]);
  const images = read('src/handlers/midia/imagem.js').match(/const FILTROS = \{([\s\S]*?)^\};/m)[1];
  for (const match of images.matchAll(/^ {2}([\w-]+):\s*\{/gm)) if (match[1] !== 'cinema') names.add(match[1]);
  const imageAliases = read(dispatch + '/menus.js').match(/const imageCommandAliases = \{([^}]+)\}/)[1];
  for (const match of imageAliases.matchAll(/\b([\w-]+):/g)) names.add(match[1]);
  const football = read('src/handlers/futebol/futebol-api.js').match(/const FOOTBALL_LEAGUE_ALIASES = Object\.freeze\(\{([\s\S]*?)\}\);/)[1];
  for (const match of football.matchAll(/\b([\w-]+):/g)) { names.add(match[1]); names.add(match[1] + 'jg'); }
  names.add('brasileiraojg');
  Object.keys(require('../../src/config/tico-community-games').COMMAND_GAMES).forEach(name=>names.add(name));
  const vip = read('src/handlers/financeiro/tico-vip.js');
  const vipPublic = vip.match(/!\['backupvip', 'restaurarvip'\]\.includes\(command\.name\)/);
  assert.ok(vipPublic, 'declaração de comandos públicos VIP');
  quoted(vipPublic[0]).forEach(name => names.add(name));
  return { names, ownerOnly };
}

test('catálogo editorial tem entradas públicas válidas, únicas por ação, e rastreáveis ao roteador', () => {
  const catalog = getPublicCommandCatalog();
  const { names, ownerOnly } = declaredCommands();
  assert.equal(catalog.schemaVersion, 1);
  assert.equal(catalog.prefix, '/');
  assert.deepEqual(Object.keys(catalog), ['schemaVersion', 'prefix', 'categories', 'commands', 'counts']);
  assert.ok(catalog.categories.length >= 12);
  assert.ok(catalog.commands.length >= 400, 'cobertura das áreas públicas documentadas');
  const categories = new Set(catalog.categories.map(category => category.id));
  assert.equal(categories.size, catalog.categories.length);
  const ids = new Set();
  const signatures = new Set();
  const aliasOwners = new Map();
  const token = /^[\p{L}\p{N}_-]+$/u;
  for (const entry of catalog.commands) {
    assert.match(entry.id, /^[a-z0-9_-]+$/);
    assert.ok(!ids.has(entry.id), entry.id); ids.add(entry.id);
    const signature = entry.command + '|' + entry.usage;
    assert.ok(!signatures.has(signature), signature); signatures.add(signature);
    assert.ok(categories.has(entry.category), entry.category);
    assert.match(entry.command, token);
    assert.ok(entry.description.length > 5 && entry.description.length <= 350);
    assert.ok(entry.usage.startsWith('/' + entry.command));
    assert.ok(entry.examples.length && entry.examples.every(example => example.startsWith('/' + entry.command)));
    assert.ok(['private', 'group', 'both', 'conditional'].includes(entry.context));
    assert.ok(['everyone', 'group-admin', 'group-moderator', 'conditional'].includes(entry.permission));
    assert.ok(['free-group', 'group-plan', 'conditional'].includes(entry.access));
    for (const name of [entry.command, ...entry.aliases]) {
      assert.match(name, token);
      assert.ok(names.has(name), name + ' ausente dos despachantes/mapas de comandos');
      assert.ok(!ownerOnly.has(name), 'Comando global privado: ' + name);
      assert.doesNotMatch(name, /^(?:ticoloja-|ticopet-|playlist-(?:add|clear)|admin-|debug)/u);
      if (name !== entry.command) {
        assert.ok(!aliasOwners.has(name), 'Alias duplicado: ' + name);
        aliasOwners.set(name, entry.command);
      }
    }
    if (entry.access === 'free-group' && entry.context !== 'conditional' &&
      !/[<>\[\]]/u.test(entry.examples[0])) assert.ok(isFreeGroupCommandAllowed(entry.examples[0]), entry.id);
  }
  const serialized = JSON.stringify(catalog);
  assert.doesNotMatch(serialized, /(?:ownerJid|inviteCode|PIX_KEY|@s\.whatsapp\.net|@g\.us|pixKey|adminKey|https:\/\/chat\.whatsapp\.com\/[a-zA-Z0-9]+)/iu);
  assert.deepEqual(Object.keys(catalog.categories[0]), ['id', 'label', 'description']);
});

test('contagem central deduplica variantes, aliases e nomes com caixa distinta', () => {
  const commands = [
    { command: 'level', aliases: ['nivel', 'LEVEL'] },
    { command: 'level', aliases: ['nivel'] },
    { command: 'nível', aliases: ['NIVEL', 'perfil'] },
    { command: 'perfil', aliases: [] },
  ];
  assert.deepEqual(countPublicCommands(commands, [{id:'tools'}]), {
    primaryCommands: 3, aliases: 1, totalNames: 4, documentedActions: 4, categories: 1,
  });
  assert.deepEqual(countPublicCommands([], []), {
    primaryCommands: 0, aliases: 0, totalNames: 0, documentedActions: 0, categories: 0,
  });
  const catalog = getPublicCommandCatalog();
  const names = new Set(catalog.commands.flatMap(entry => [entry.command, ...entry.aliases]).map(name => name.toLowerCase()));
  assert.equal(catalog.counts.totalNames, names.size);
  assert.equal(catalog.counts.documentedActions, catalog.commands.length);
  assert.deepEqual(getPublicCommandCounts(), catalog.counts);
  assert.equal(getTotalCommands(), new Set(catalog.commands.map(entry => entry.command.toLowerCase())).size);
  assert.equal(getTotalCommands() + catalog.counts.aliases, names.size);
});

test('permissões de variantes e acesso gratuito são explícitos e não confundem o Admin global', () => {
  const { commands } = getPublicCommandCatalog();
  const find = (command, usage = '/' + command) => commands.find(entry => entry.command === command && entry.usage === usage);
  assert.equal(find('level').permission, 'everyone');
  assert.equal(find('level').context, 'group');
  assert.equal(find('level', '/level <on/off>').permission, 'group-admin');
  assert.equal(find('atividade').access, 'free-group');
  assert.equal(find('atividade', '/atividade <semanal/on/off>').access, 'group-plan');
  assert.equal(find('ban', '/ban @membro').permission, 'group-moderator');
  assert.equal(find('menuadm').access, 'free-group');
  assert.equal(find('recuperar').context, 'private');
  assert.equal(find('pagamento', '/pagamento <basico/vip/comunidade> [período]').context, 'private');
  assert.equal(find('s').access, 'conditional', 'alias f não tem a mesma liberação do comando s');
  for (const category of CATEGORIAS) for (const menu of category.menus) {
    assert.ok(commands.some(entry => [entry.command, ...entry.aliases].includes(menu.comando)), menu.comando);
  }
  assert.match(COMMANDS_SITE_URL, /^https:\/\/tico-bot-site\.vercel\.app\/comandos\.html$/);
  assert.match(read('src/handlers/menus/principal.js'), /Documentação dos comandos: ' \+ COMMANDS_SITE_URL/);
});

test('API pública de comandos somente leitura e exportação determinística', async t => {
  assert.match(read('src/routes/api.js'), /router\.use\('\/public', require\('\.\/api\.public\.commands'\)\.createPublicCommandsRouter\(\)\);/);
  const app = express();
  app.use('/api/public', createPublicCommandsRouter());
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/public/commands';
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'public, max-age=300');
  assert.deepEqual(await response.json(), getPublicCommandCatalog());
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await fetch(url, { method })).status, 404);
  const script = path.join(root, 'src/scripts/export-command-catalog.cjs');
  assert.equal(execFileSync(process.execPath, [script], { encoding: 'utf8' }), serializePublicCommandCatalog());
  const sibling = path.resolve(root, '../../Web/Tico-Bot-Site/apps/website/assets/data/command-catalog.json');
  if (fs.existsSync(sibling)) {
    assert.equal(fs.readFileSync(sibling, 'utf8').replace(/\r\n/g, '\n'), serializePublicCommandCatalog());
  } else t.diagnostic('Checkout do Site não adjacente; exportador validado de forma independente.');
});
