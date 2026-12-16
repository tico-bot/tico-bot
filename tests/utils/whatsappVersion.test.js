'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseWhatsAppWebVersion,
  parseWppConnectVersion,
  resolveWhatsAppVersion,
} = require('../../src/utils/whatsappVersion');

function fakeResponse(body, { ok = true, status = 200 } = {}) {
  return { ok, status, text: async () => body };
}

test('extrai client_revision do sw.js em formato normal ou escapado', () => {
  assert.deepEqual(parseWhatsAppWebVersion('self.__d("client_revision": 1234567890);'), [2, 3000, 1234567890]);
  assert.deepEqual(parseWhatsAppWebVersion('"client_revision\\":987654321'), [2, 3000, 987654321]);
});

test('extrai a revisão do sw.js com múltiplos escapes do formato actual', () => {
  const sw = String.raw`client_revision\\\":1056616254`;
  assert.deepEqual(parseWhatsAppWebVersion(sw), [2, 3000, 1056616254]);
});

test('rejeita sw.js sem uma revisão numérica válida', () => {
  assert.throws(() => parseWhatsAppWebVersion('sem client revision'), /client_revision/);
  assert.throws(() => parseWhatsAppWebVersion('"client_revision": 0'), /revisão inválida/);
});

test('lê a versão atual do registro WPPConnect e remove o sufixo alpha', () => {
  assert.deepEqual(parseWppConnectVersion({ currentVersion: '2.3000.1056554060-alpha' }), [2, 3000, 1056554060]);
});

test('prioriza a versão publicada pelo próprio WhatsApp Web', async () => {
  const calls = [];
  const result = await resolveWhatsAppVersion({
    fetchImpl: async url => {
      calls.push(url);
      return fakeResponse('"client_revision":1056554060');
    },
    fetchBaileysVersion: async () => ({ version: [2, 3000, 1043857760], isLatest: true }),
    log: () => {},
  });

  assert.deepEqual(result, { version: [2, 3000, 1056554060], source: 'WhatsApp Web sw.js' });
  assert.equal(calls.length, 1);
});

test('usa o registro WPPConnect quando o endpoint do WhatsApp falha', async () => {
  const result = await resolveWhatsAppVersion({
    fetchImpl: async url => url.includes('sw.js')
      ? fakeResponse('', { ok: false, status: 403 })
      : fakeResponse(JSON.stringify({ currentVersion: '2.3000.1056554060-alpha' })),
    fetchBaileysVersion: async () => ({ version: [2, 3000, 1043857760] }),
    log: () => {},
  });

  assert.deepEqual(result, { version: [2, 3000, 1056554060], source: 'registro WPPConnect' });
});

test('usa a versão do Baileys apenas como último fallback', async () => {
  const result = await resolveWhatsAppVersion({
    fetchImpl: async () => fakeResponse('', { ok: false, status: 503 }),
    fetchBaileysVersion: async () => ({ version: [2, 3000, 1043857760], isLatest: false }),
    log: () => {},
  });

  assert.deepEqual(result, { version: [2, 3000, 1043857760], source: 'fallback Baileys' });
});

test('não reutiliza uma versão que já foi recusada com 405', async () => {
  const logs = [];
  const result = await resolveWhatsAppVersion({
    excludeVersions: [[2, 3000, 1056554060]],
    fetchImpl: async url => url.includes('sw.js')
      ? fakeResponse('"client_revision":1056554060')
      : fakeResponse(JSON.stringify({ currentVersion: '2.3000.1056554060-alpha' })),
    fetchBaileysVersion: async () => ({ version: [2, 3000, 1043857760] }),
    log: message => logs.push(message),
  });

  assert.deepEqual(result, { version: [2, 3000, 1043857760], source: 'fallback Baileys' });
  assert.equal(logs.length, 2);
});

test('interrompe quando todas as fontes devolvem versões já recusadas', async () => {
  await assert.rejects(
    () => resolveWhatsAppVersion({
      excludeVersions: [[2, 3000, 1056554060], [2, 3000, 1043857760]],
      fetchImpl: async url => url.includes('sw.js')
        ? fakeResponse('"client_revision":1056554060')
        : fakeResponse(JSON.stringify({ currentVersion: '2.3000.1056554060-alpha' })),
      fetchBaileysVersion: async () => ({ version: [2, 3000, 1043857760] }),
      log: () => {},
    }),
    /todas as versões disponíveis/i,
  );
});
