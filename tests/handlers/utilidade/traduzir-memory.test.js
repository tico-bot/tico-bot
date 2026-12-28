'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const consultas = require('../../../src/handlers/utilidade/consultas');
const legado = require('../../../src/handlers/texto');
const dispatchUtilidades = require('../../../src/services/tico-router/dispatch/utilidades');
const { createCommandTextTools } = require('../../../src/services/tico-router/command-text');

function criarHarness() {
  const enviados = [];
  const jid = '5565000000000@s.whatsapp.net';
  return {
    enviados, jid,
    sock: { async sendMessage(_jid, payload) { enviados.push(payload); } },
    msg: { key: { remoteJid: jid, id: 'memoria-1' }, message: {} },
    texto() { return enviados.filter(payload => typeof payload.text === 'string').map(payload => payload.text).join('\n'); },
  };
}

function resposta(matches, translatedText = 'Sugestao automatica nao confiavel') {
  return { responseStatus: 200, responseData: { translatedText }, matches };
}

function entrada(options = {}) {
  return {
    id: '12345', match: 1, segment: 'Good morning', translation: 'Bom dia',
    source: 'en-GB', target: 'pt-BR', 'created-by': 'archive',
    ...options,
  };
}

function mockFetch(t, payload) {
  return t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, status: 200, json: async () => payload,
  }));
}

async function despachar(h, caption) {
  const { matchCmd, matchCmdStart, normalizeCommandCaption } = createCommandTextTools(['!', '.', '/', ',', '#']);
  const comando = normalizeCommandCaption(caption);
  return dispatchUtilidades({
    sock: h.sock, msg: h.msg, jid: h.jid, cmd: comando, cmdWord: comando.split(/\s+/)[0], caption: comando,
  }, { matchCmd, matchCmdStart, utilidadeHandler: consultas });
}


test('traduzir pelo dispatcher usa mt=1 e traduz texto arbitrário sem correspondência na memória', async t => {
  const h = criarHarness();
  const fetchMock = mockFetch(t, resposta([], 'Bom dia'));

  assert.equal(await despachar(h, '/traduzir en Good morning'), true);
  assert.equal(fetchMock.mock.callCount(), 1);
  const [url, options] = fetchMock.mock.calls[0].arguments;
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://api.mymemory.translated.net');
  assert.equal(parsed.searchParams.get('mt'), '1');
  assert.equal(parsed.searchParams.get('q'), 'Good morning');
  assert.equal(parsed.searchParams.get('langpair'), 'en|pt');
  assert.equal(options.redirect, 'error');
  assert.match(h.texto(), /Tradução/);
  assert.match(h.texto(), /Bom dia/);
});

test('resposta com tradução automática ou memória usa translatedText sem exigir correspondência humana', async t => {
  const h = criarHarness();
  mockFetch(t, resposta([
    entrada({ id: '0', translation: 'Bom dia', 'created-by': 'MT!' }),
    entrada({ match: 0.99, translation: 'Outra sugestão' }),
  ], 'Bom dia'));
  assert.equal(await despachar(h, '/traduzir en Good morning'), true);
  assert.match(h.texto(), /Bom dia/);
  assert.doesNotMatch(h.texto(), /Outra sugestão|Nenhuma tradução humana/);
});

test('aviso de cota não é apresentado como tradução', async t => {
  const h = criarHarness();
  mockFetch(t, resposta([], 'MYMEMORY WARNING: quota exceeded'));
  await despachar(h, '/traduzir en Good morning');
  assert.match(h.texto(), /Erro ao traduzir/);
  assert.doesNotMatch(h.texto(), /MYMEMORY WARNING/);
});

test('status ou payload inválido não é apresentado como tradução bem-sucedida', async t => {
  const h = criarHarness();
  const fetchMock = mockFetch(t, { responseStatus: 429, responseData: { translatedText: 'Indisponível' } });
  await despachar(h, '/traduzir en Good morning');
  fetchMock.mock.mockImplementation(async () => ({
    ok: true, status: 200, json: async () => ({ responseStatus: 200, responseData: { translatedText: 123 } }),
  }));
  await despachar(h, '/traduzir en Good morning');
  assert.equal(h.texto().match(/Erro ao traduzir/g)?.length, 2);
  assert.doesNotMatch(h.texto(), /Indisponível|123/);
});

test('texto inalterado é reportado de forma transparente', async t => {
  const h = criarHarness();
  mockFetch(t, resposta([], 'Felipe'));
  await despachar(h, '/traduzir en Felipe');
  assert.match(h.texto(), /Felipe/);
  assert.match(h.texto(), /serviço retornou o mesmo texto/);
});

test('consulta admite mensagem citada e par explícito com tradução automática', async t => {
  const h = criarHarness();
  h.msg.message = { extendedTextMessage: { contextInfo: { quotedMessage: { conversation: 'Good morning' } } } };
  const fetchMock = mockFetch(t, resposta([], 'Buenos días'));
  await despachar(h, '!traduzir en-es');
  const url = new URL(fetchMock.mock.calls[0].arguments[0]);
  assert.equal(url.searchParams.get('mt'), '1');
  assert.equal(url.searchParams.get('langpair'), 'en|es');
  assert.equal(url.searchParams.get('q'), 'Good morning');
  assert.match(h.texto(), /Buenos días/);
});

test('entrada acima dos 500 bytes não é cortada nem enviada ao provedor', async t => {
  const h = criarHarness();
  const fetchMock = mockFetch(t, resposta([], 'Bom dia'));
  await despachar(h, '/traduzir en ' + 'é'.repeat(251));
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.match(h.texto(), /500 bytes/);
});

test('handler legado é a mesma função central sem Google Translate', async t => {
  assert.equal(legado.handleTraduzir, consultas.handleTraduzir);
  const h = criarHarness();
  const fetchMock = mockFetch(t, resposta([], 'Bom dia'));
  await legado.handleTraduzir(h.sock, h.msg, h.jid, '!traduzir en Good morning');
  assert.equal(new URL(fetchMock.mock.calls[0].arguments[0]).searchParams.get('mt'), '1');
  assert.match(h.texto(), /Bom dia/);
});
