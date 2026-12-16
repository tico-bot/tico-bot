'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const { fetchBuffer, fetchJson } = require('../src/fetchurl');
const ticoConnect = require('../src/services/tico-connect');

test('fetchurl preserva compatibilidade com a implementação central do Tico Connect', () => {
  assert.equal(fetchBuffer, ticoConnect.fetchBuffer);
  assert.equal(fetchJson, ticoConnect.fetchJson);
});

test('clientes HTTP aceitam cabeçalhos grandes e seguem redirects relativos com limite', async t => {
  const largeHeader = 'x'.repeat(20 * 1024);
  const server = http.createServer((request, response) => {
    if (request.url === '/buffer') {
      response.writeHead(200, { 'x-large-test': largeHeader });
      response.end('buffer-ok');
      return;
    }
    if (request.url === '/json') {
      response.writeHead(200, { 'x-large-test': largeHeader, 'content-type': 'application/json' });
      response.end(JSON.stringify({ ok: true }));
      return;
    }
    if (request.url === '/redirect-buffer') {
      response.writeHead(302, { location: '/buffer' });
      response.end();
      return;
    }
    if (request.url === '/redirect-json') {
      response.writeHead(302, { location: '/json' });
      response.end();
      return;
    }
    if (request.url === '/loop') {
      response.writeHead(302, { location: '/loop' });
      response.end();
      return;
    }
    if (request.url === '/redirect-external') {
      response.writeHead(302, { location: 'https://example.com/media' });
      response.end();
      return;
    }
    if (request.url === '/large-stream') {
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.write('12345');
      response.end('67890');
      return;
    }
    response.writeHead(404);
    response.end('not found');
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const baseUrl = 'http://127.0.0.1:' + server.address().port;

  assert.equal((await fetchBuffer(baseUrl + '/buffer')).toString(), 'buffer-ok');
  assert.equal((await fetchBuffer(baseUrl + '/redirect-buffer')).toString(), 'buffer-ok');
  assert.deepEqual(await fetchJson(baseUrl + '/json'), { ok: true });
  assert.deepEqual(await fetchJson(baseUrl + '/redirect-json'), { ok: true });
  await assert.rejects(fetchJson(baseUrl + '/loop'), /muitos redirecionamentos/);

  assert.equal((await fetchBuffer(baseUrl + '/buffer', {
    maxBytes: 32,
    allowedHosts: ['127.0.0.1'],
  })).toString(), 'buffer-ok');
  await assert.rejects(
    fetchBuffer(baseUrl + '/large-stream', { maxBytes: 7 }),
    /excede o limite/
  );
  await assert.rejects(
    fetchBuffer(baseUrl + '/buffer', { maxBytes: 2 }),
    /excede o limite/
  );
  await assert.rejects(
    fetchBuffer(baseUrl + '/redirect-external', { allowedHosts: ['127.0.0.1'] }),
    /host de destino não permitido/
  );
});
