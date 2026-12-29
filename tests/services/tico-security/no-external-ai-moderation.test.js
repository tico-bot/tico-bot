'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const path = require('node:path');
const manifest = require('../../../package.json');
const lock = require('../../../package-lock.json');
const { processContentModerationMessage } = require('../../../src/services/tico-security/message-filter-moderation');

const root = path.join(__dirname, '../../..');

test('the removed AI SDKs and unused semantic moderation code remain absent', () => {
  for (const name of ['openai', '@google/generative-ai', 'cohere-ai']) {
    assert.equal(manifest.dependencies?.[name], undefined);
    assert.equal(lock.packages[''].dependencies?.[name], undefined);
    assert.equal(
      Object.keys(lock.packages).some(key => key.endsWith('/node_modules/' + name) || key === 'node_modules/' + name),
      false,
    );
  }
  for (const filename of [
    'src/handlers/grupo/moderacao-midias.classificador.js',
    'src/models/ModeracaoMidiaPendente.js',
    'src/models/groups/ModeracaoMidiaPendente.js',
  ]) {
    assert.equal(existsSync(path.join(root, filename)), false, filename);
  }
});

test('image moderation follows the configured type rule without downloading or contacting external classifiers', async (t) => {
  let networkCalls = 0;
  t.mock.method(global, 'fetch', async () => {
    networkCalls++;
    throw new Error('unexpected external request');
  });
  const group = '120363000000000088@g.us';
  const member = '5511888888888@s.whatsapp.net';
  const msg = {
    key: { remoteJid: group, participant: member, id: 'local-only-img' },
    message: { imageMessage: { mimetype: 'image/jpeg' } },
  };
  const calls = [];
  const sock = {
    async sendMessage(jid, payload) {
      calls.push({ jid, payload });
      return {};
    },
    async updateMediaMessage() { throw new Error('unexpected media download'); },
  };
  const options = {
    sock, msg, content: msg.message, jid: group, senderJid: member,
    isAdmin: async () => false,
    getVerifiedGroupParticipant: async () => ({ id: member }),
  };
  assert.equal(await processContentModerationMessage({
    ...options, cfgGrupo: {},
  }), false);
  assert.deepEqual(calls, []);
  assert.equal(await processContentModerationMessage({
    ...options, cfgGrupo: { antiImgAtivo: true, antiImgMode: 'del' },
  }), true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].payload.delete, msg.key);
  assert.equal(networkCalls, 0);
});

// Existing, explicitly approved integrations stay confined to their original
// code paths. These are narrow content exceptions, not whole-file exemptions.
const REMBG_INSTALL = 'node src/scripts/install-rembg.js';
const REMBG_PATHS = new Set([
  'src/scripts/install-rembg.js',
  'src/scripts/remove-image-background.py',
  'src/services/tico-media/background-removal.js',
  'src/handlers/midia/imagem.js',
]);
const REMOVE_BG_PATH = 'src/handlers/midia/imagem.js';
const CBF_PATH = 'src/handlers/diversao/brasileirao-cbf.js';
const TRANSLATION_PATH = 'src/handlers/utilidade/consultas.js';

const rembgReference = /(?:install-rembg\.js|remove-image-background\.py|\.background-removal-runtime|\bremoverFundoComIA\b|\bREMBG_[A-Z_]+\b|\bEREMBG_NOT_INSTALLED\b|\brembg\b|\bonnxruntime\b)/giu;
const removeBgReference = /(?:REMOVEBG_KEY|(?:api\.)?remove\.bg)/giu;
const jinaReference = /(?:api|r)\.jina\.ai/iu;
const memoryLookup = /const url = new URL\('https:\/\/api\.mymemory\.translated\.net\/get'\);\s*url\.searchParams\.set\('q', texto\);\s*url\.searchParams\.set\('langpair', origem \+ '\|' \+ destino\);\s*url\.searchParams\.set\('mt', '1'\);/u;
const forbiddenProviders = /(?:api\.openai\.com|omni-moderation-latest|api\.cohere\.(?:ai|com)|generativelanguage\.googleapis\.com|api\.mymemory\.translated\.net|translate(?:-pa)?\.googleapis\.com|translate\.google\.com|translation\.googleapis\.com|(?:www\.)?googleapis\.com\/language\/translate|api(?:-free)?\.deepl\.com|@google-cloud\/translate|google-translate-api|OPENAI_API_KEY|GEMINI_API_KEY|COHERE_API_KEY|@google\/generative-ai|["'](?:openai|cohere-ai)["']|node_modules\/(?:openai|cohere-ai|rembg)(?:\/|"))/iu;

function commandsFromPostinstall(value) {
  return typeof value === 'string' ? value.split(/\s*&&\s*/u) : [];
}

function forbiddenIntegration(file, rawSource) {
  let source = rawSource;
  if (file === TRANSLATION_PATH && source.includes('api.mymemory.translated.net')) {
    if (!memoryLookup.test(source)) return true;
    // Remove exactly one approved translation lookup, not all host occurrences.
    source = source.replace(memoryLookup, '');
  }

  // An approved integration must not mask a prohibited SDK/end point.
  if (forbiddenProviders.test(source)) return true;

  if (file === 'package.json') {
    // Only the original standalone postinstall command is permitted to invoke
    // the local background-removal installer; not dependencies or other scripts.
    let pkg;
    try { pkg = JSON.parse(source); } catch { return true; }
    const commands = commandsFromPostinstall(pkg.scripts?.postinstall);
    if (commands.filter(command => command === REMBG_INSTALL).length === 1) {
      pkg.scripts.postinstall = commands.filter(command => command !== REMBG_INSTALL).join(' && ');
    }
    source = JSON.stringify(pkg);
  }

  // The repository validator only skips the local runtime directory; this
  // metadata is not permission to import or call the model from that script.
  if (file === 'src/scripts/validate-repository.cjs') {
    source = source.replace("'.background-removal-runtime',", '');
  }

  // O Studio reutiliza somente a função local previamente aprovada, sem novos modelos ou APIs.
  if (file === 'src/services/tico-media/sticker-studio.js') {
    source = source.replace("const { removerFundoComIA, removerFundoCorSolida } = require('./background-removal');", '');
    source = source.replace('(dependencies.removeBackground||removerFundoComIA)(source,{timeout:60000})', '');
  }
  if (REMBG_PATHS.has(file)) source = source.replace(rembgReference, '');
  if (file === REMOVE_BG_PATH) source = source.replace(removeBgReference, '');
  if (file === CBF_PATH) source = source.replace(/https:\/\/r\.jina\.ai\//gu, '');

  // String.replace with a global regex does not retain state, but .test does;
  // fresh instances keep the remaining scan deterministic across files.
  return new RegExp(rembgReference.source, 'iu').test(source) ||
    new RegExp(removeBgReference.source, 'iu').test(source) ||
    jinaReference.test(source);
}

test('approved essential integrations do not authorize other paths or additional AI providers', () => {
  assert.equal(forbiddenIntegration(REMOVE_BG_PATH, 'hostname: "api.remove.bg"'), false);
  assert.equal(forbiddenIntegration('src/handlers/another.js', 'hostname: "api.remove.bg"'), true);
  assert.equal(forbiddenIntegration('src/services/tico-media/background-removal.js', 'const x = "rembg";'), false);
  assert.equal(forbiddenIntegration('src/handlers/another.js', 'const x = "rembg";'), true);
  assert.equal(forbiddenIntegration('src/scripts/validate-repository.cjs', "'.background-removal-runtime',"), false);
  assert.equal(forbiddenIntegration('src/scripts/validate-repository.cjs', 'const x = "rembg";'), true);
  assert.equal(forbiddenIntegration(CBF_PATH, 'const url = "https://r.jina.ai/http://www.cbf.com.br";'), false);
  assert.equal(forbiddenIntegration('src/handlers/another.js', 'const url = "https://r.jina.ai/http://www.cbf.com.br";'), true);
  assert.equal(forbiddenIntegration(CBF_PATH, 'const url = "https://api.jina.ai/";'), true);
  assert.equal(forbiddenIntegration(CBF_PATH, 'const url = "http://r.jina.ai/";'), true);
  assert.equal(forbiddenIntegration(REMOVE_BG_PATH, 'require("openai")'), true);
  assert.equal(forbiddenIntegration(REMOVE_BG_PATH, 'require("@google/generative-ai")'), true);
  assert.equal(forbiddenIntegration(CBF_PATH, 'require("cohere-ai")'), true);
  assert.equal(forbiddenIntegration(TRANSLATION_PATH, 'https://translate.googleapis.com/translate_a/single'), true);
  assert.equal(forbiddenIntegration(TRANSLATION_PATH, [
    "const url = new URL('https://api.mymemory.translated.net/get');",
    "url.searchParams.set('q', texto);",
    "url.searchParams.set('langpair', origem + '|' + destino);",
    "url.searchParams.set('mt', '1');",
  ].join('\n')), false);
  assert.equal(forbiddenIntegration('src/handlers/another.js', [
    "const url = new URL('https://api.mymemory.translated.net/get');",
    "url.searchParams.set('q', texto);",
    "url.searchParams.set('langpair', origem + '|' + destino);",
    "url.searchParams.set('mt', '1');",
  ].join('\n')), true);
  assert.equal(forbiddenIntegration('package.json', JSON.stringify({ scripts: { postinstall: REMBG_INSTALL } })), false);
  assert.equal(forbiddenIntegration('package.json', JSON.stringify({ scripts: { postinstall: REMBG_INSTALL, start: REMBG_INSTALL } })), true);
  assert.equal(forbiddenIntegration('package.json', JSON.stringify({ scripts: { postinstall: REMBG_INSTALL }, dependencies: { rembg: '1' } })), true);
});

test('active source, manifests and deployment templates use only the approved scoped integrations', () => {
  const { readdirSync, readFileSync, statSync } = require('node:fs');
  const files = [];
  function scan(target) {
    if (!existsSync(target)) return;
    if (statSync(target).isDirectory()) {
      for (const item of readdirSync(target, { withFileTypes: true })) {
        if (['node_modules', '.git', 'data', 'assets', 'tests', 'test', 'dist'].includes(item.name)) continue;
        scan(path.join(target, item.name));
      }
    } else if (!/\.test\.[cm]?js$/u.test(target) &&
      (/\.(?:[cm]?js|ts|py|json|ya?ml|sh|ps1)$/u.test(target) || /(?:Dockerfile|\.env\.example)$/u.test(target))) {
      files.push(target);
    }
  }
  for (const item of ['src', 'functions', 'package.json', 'package-lock.json', '.env.example', 'Dockerfile', 'render.yaml']) {
    scan(path.join(root, item));
  }
  const violations = files.filter(file => {
    const relative = path.relative(root, file).split(path.sep).join('/');
    return forbiddenIntegration(relative, readFileSync(file, 'utf8'));
  });
  assert.deepEqual(violations.map(file => path.relative(root, file)), []);
});

test('the dependency lock agrees with the manifest and only the approved rembg installer is provisioned', () => {
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    const normalized = value => Object.entries(value || {}).sort(([a], [b]) => a.localeCompare(b));
    assert.deepEqual(normalized(manifest[field]), normalized(lock.packages[''][field]), field);
  }
  const commands = commandsFromPostinstall(manifest.scripts?.postinstall);
  assert.equal(commands.filter(command => command === REMBG_INSTALL).length, 1);
  assert.doesNotMatch(commands.filter(command => command !== REMBG_INSTALL).join(' && '), /rembg|remove\.bg|REMOVEBG_KEY/iu);
});
