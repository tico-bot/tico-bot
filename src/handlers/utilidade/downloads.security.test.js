'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const {
  _isPublicAddress,
  _validateExternalUrl,
  _requestExternalResponse,
} = require('./downloads');

test('blocks private, loopback, link-local, and special-use IP addresses', () => {
  assert.equal(_isPublicAddress('127.0.0.1', 4), false);
  assert.equal(_isPublicAddress('10.2.3.4', 4), false);
  assert.equal(_isPublicAddress('169.254.169.254', 4), false);
  assert.equal(_isPublicAddress('::1', 6), false);
  assert.equal(_isPublicAddress('fe80::1', 6), false);
  assert.equal(_isPublicAddress('::ffff:127.0.0.1', 6), false);
  assert.equal(_isPublicAddress('8.8.8.8', 4), true);
  assert.equal(_isPublicAddress('2606:4700:4700::1111', 6), true);
});

test('rejects non-HTTPS links and embedded credentials', async () => {
  await assert.rejects(_validateExternalUrl('http://example.com'), /HTTPS público/);
  await assert.rejects(_validateExternalUrl('https://user:pass@example.com'), /HTTPS público/);
});

test('rejects literal and DNS-resolved private destinations', async () => {
  await assert.rejects(_validateExternalUrl('https://127.0.0.1'), /não permitido/);
  await assert.rejects(_validateExternalUrl('https://[::1]'), /não permitido/);
  await assert.rejects(_validateExternalUrl('https://localhost'), /não permitido/);
});

test('aceita cabeçalhos de resposta maiores que o limite padrão do Node ao validar links', async t => {
  const largeHeader = 'x'.repeat(20 * 1024);
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'x-large-test': largeHeader });
    response.end('ok');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const response = await _requestExternalResponse(
    `http://127.0.0.1:${server.address().port}/`,
    { requestFn: http.get, timeoutMs: 2_000 }
  );
  assert.equal(response.headers['x-large-test'], largeHeader);
  response.destroy();
});
