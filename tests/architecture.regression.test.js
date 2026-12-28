'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAsyncTtlCache } = require('../src/services/tico-cache');
const { registerProcessGuards } = require('../src/services/tico-runtime/process-lifecycle');
const { avaliarResultadoRemocao } = require('../src/handlers/grupo/moderacao/resultados');
const { findPendingMusicByToken } = require('../src/handlers/utilidade/downloads/pendentes');
const dispatchGrupo = require('../src/services/tico-router/dispatch/grupo');
const { createCommandTextTools } = require('../src/services/tico-router/command-text');

const first = '5511999999999@s.whatsapp.net';
const second = '5511888888888@s.whatsapp.net';

test('moderação não confirma outro destinatário mesmo com lotes de tamanho igual', () => {
  const [result] = avaliarResultadoRemocao([{ jid: second, status: 200 }], [first]);
  assert.equal(result.ok, false);
  assert.equal(result.status, 'sem confirmação');
});

test('moderação distingue ordem invertida, falha parcial e resposta sem JID', () => {
  const results = avaliarResultadoRemocao([{ id: second, status: 403 }, { jid: first, status: '200' }], [first, second]);
  assert.deepEqual(results.map(r => r.ok), [true, false]);
  assert.equal(avaliarResultadoRemocao({ status: 200 }, [first])[0].ok, true);
  assert.equal(avaliarResultadoRemocao([], [first])[0].ok, false);
});

for (const op of ['clear', 'invalidate']) {
  test('cache ignora uma carga antiga concluída depois de ' + op, async () => {
    const cache = createAsyncTtlCache();
    const gate = Promise.withResolvers();
    const old = cache.getOrLoad('group', () => gate.promise);
    cache[op]('group');
    const fresh = cache.getOrLoad('group', () => 'new');
    await fresh;
    gate.resolve('old');
    assert.equal(await old, 'old');
    assert.equal(await cache.getOrLoad('group', () => 'miss'), 'new');
    assert.equal(cache.getState('group').inFlight, false);
  });
}

test('encerramento aguarda a gravação assíncrona antes de liberar o lock', async () => {
  const events = [];
  const proc = new EventEmitter();
  const gate = Promise.withResolvers();
  proc.exit = code => events.push(code);
  const dispose = registerProcessGuards({
    processRef: proc,
    saveData: async () => { await gate.promise; events.push('saved'); },
    releaseLock: async () => events.push('released'),
  });
  const close = proc.listeners('SIGTERM')[0];
  const done = close('SIGTERM');
  assert.equal(close('SIGINT'), done);
  assert.deepEqual(events, []);
  gate.resolve();
  await done;
  assert.deepEqual(events, ['saved', 'released', 0]);
  dispose();
  assert.equal(proc.listenerCount('SIGTERM'), 0);
});

test('busca de música por token respeita a remoção e os aliases', () => {
  const pending = { interactiveToken: '1234567890abcdef' };
  const store = new Map([[first, pending], ['123@lid', pending]]);
  assert.equal(findPendingMusicByToken(store, ''), null);
  assert.equal(findPendingMusicByToken(store, 'invalido'), null);
  assert.equal(findPendingMusicByToken(store, pending.interactiveToken), pending);
  store.clear();
  assert.equal(findPendingMusicByToken(store, pending.interactiveToken), null);
});

for (const [cmdWord, action] of [['!rebaixar', 'demote'], ['/promover', 'promote']]) {
  test('roteador entrega ' + cmdWord + ' uma vez, com os argumentos originais', async () => {
    const calls = [];
    const ctx = { sock: {}, msg: {}, content: {}, jid: '1@g.us', cmdWord, cmd: cmdWord, botJid: second };
    const deps = {
      ...createCommandTextTools(),
      grupoHandler: { handlePromoverRebaixar: (...args) => calls.push(args) },
      contactNames: {},
    };
    assert.equal(await dispatchGrupo(ctx, deps), true);
    assert.deepEqual(calls, [[ctx.sock, ctx.msg, ctx.content, ctx.jid, action, second, deps.contactNames]]);
  });
}

test('tempo não inventa data de entrada quando faltam metadados', async () => {
  const { handleTempo } = require('../src/handlers/grupo/info');
  const jid = '120363123444444444@g.us';
  const messages = [];
  const sock = {
    groupMetadata: async () => ({ participants: [{ id: first }] }),
    sendMessage: async (_, payload) => messages.push(payload),
  };
  await handleTempo(sock, { key: { remoteJid: jid, participant: first } }, {}, jid);
  assert.deepEqual(messages[0].mentions, [first]);
  assert.match(messages[0].text, /Não encontrei a data de entrada/);
});

test('consulta administrativa usa o PN conhecido e mantém o LID sem conversão fictícia', async () => {
  const registrar = require('../src/routes/api/admin-contas');
  const routes = new Map();
  const router = {
    get: (path, ...args) => routes.set(path, args.at(-1)),
    post() {},
  };
  const lid = '123456789@lid';
  const res = { json: value => value, status: code => assert.fail('HTTP ' + code) };
  const query = data => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => data });
  const { createAdminUserDirectory } = require('../src/services/tico-admin-user-directory');
  for (const aliases of [[lid], [lid, first]]) {
    const adminDirectory = createAdminUserDirectory({
      resolveMappings: async (_ids, options) => {
        assert.equal(options.verifiedOnly, true);
        return aliases.length === 2 ? [{ lid, pn: first }] : [];
      },
      Usuario: { find: filter => query(filter.passwordHash ? [] : [{ idWhatsApp: lid, nome: 'Teste' }]) },
      CarteiraGrupo: { find: () => query([]) },
      calcularLevel: () => 1,
    });
    registrar(router, { adminDirectory });
    const data = await routes.get('/admin/usuario/:idWhatsApp')({ params: { idWhatsApp: lid } }, res);
    assert.equal(data.usuario.telefone, aliases.length === 1 ? '—' : first.split('@')[0]);
  }
});

test('medidores usam frases completas nos limites de 0 e 100 por cento', async t => {
  const medidores = require('../src/handlers/diversao/brincadeiras/medidores');
  const random = t.mock.method(Math, 'random', () => 0);
  const jid = '123@g.us';
  const msg = { key: { remoteJid: jid, participant: first } };
  const name = 'Ana $&';
  const contactNames = { [first]: name };
  for (const value of [0, 0.99999]) {
    random.mock.mockImplementation(() => value);
    for (const fn of ['handleGado', 'handleCorno', 'handlePeitudo', 'handleBundudo', 'handleCuzudo']) {
      const sent = [];
      const sock = { sendMessage: async (_, payload) => sent.push(payload) };
      await medidores[fn](sock, msg, {}, jid, name, contactNames);
      assert.equal(sent.length, 1);
      assert.ok(sent[0].text.includes(name));
      assert.ok(sent[0].text.includes(value ? '*100%*' : '*0%*'));
      assert.doesNotMatch(sent[0].text, /\{nome\}|undefined/);
      assert.deepEqual(sent[0].mentions, []);
    }
  }
});

test('o runner não lê nem grava o histórico de produção', t => {
  const fs = require('node:fs');
  const persistence = require('../src/utils/persistence');
  const originalRead = fs.readFileSync;
  const originalWrite = fs.writeFileSync;
  const accesses = [];
  for (const [method, original] of [['readFileSync', originalRead], ['writeFileSync', originalWrite]]) {
    t.mock.method(fs, method, (file, ...args) => {
      if (String(file).startsWith(persistence.DATA_FILE)) {
        accesses.push(method);
        throw new Error('Acesso indevido ao histórico durante o teste');
      }
      return original(file, ...args);
    });
  }
  persistence.loadData();
  persistence.saveData();
  assert.deepEqual(accesses, []);
});
