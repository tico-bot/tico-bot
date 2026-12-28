'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const Usuario = require('../../src/models/Usuario');

process.env.JWT_SECRET = 'admin-gold-route-test-secret-with-sufficient-length';
process.env.ADMIN_KEY = 'admin-gold-route-test-key';

const apiRouter = require('../../src/routes/api');

const hashJid = 'd23b8219b6e190895ed5fa806b1bd870dca466ac21a89b0d@s.whatsapp.net';
const adminJid = '5511999999999@s.whatsapp.net';
const originalUsuarioFindOne = Usuario.findOne;
const adminToken = jwt.sign(
  { tokenType: 'admin-session', idWhatsApp: adminJid, tokenVersion: 0, role: 'admin', sessionId: 'gold-route-test' },
  process.env.JWT_SECRET,
  { expiresIn: '5m' },
);

let server;
let baseUrl;

test.before(async () => {
  Usuario.findOne = () => ({
    select() { return this; },
    lean: async () => ({ idWhatsApp: adminJid, role: 'admin', tokenVersion: 0 }),
  });
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  Usuario.findOne = originalUsuarioFindOne;
});

test('admin gold adjustment rejects opaque hexadecimal PN IDs before touching the database', async () => {
  const response = await fetch(`${baseUrl}/admin/usuario/${encodeURIComponent(hashJid)}/gold`, {
    method: 'PATCH',
    headers: {
      authorization: `Bearer ${adminToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ idGrupo: '120363000000000000@g.us', valor: 100000, operacao: 'dar' }),
  });

  assert.equal(response.status, 400);
  const body = await response.json();
  assert.match(body.error, /Identificador inválido/);
});

test('admin API blocks default, direct and set credit before wallet access', async () => {
  for (const operacao of [undefined, 'dar', 'definir', 'set']) {
    const response = await fetch(baseUrl + '/admin/usuario/' + encodeURIComponent(adminJid) + '/gold', {
      method: 'PATCH',
      headers: { authorization: 'Bearer ' + adminToken, 'content-type': 'application/json' },
      body: JSON.stringify({ idGrupo: '120363000000000000@g.us', valor: 100, operacao, motivo: 'Ajuste ficticio para testar politica' }),
    });
    assert.equal(response.status, 403);
  }
});

test('admin API requires reason on debit and denies regular member without admin session', async () => {
  const url = baseUrl + '/admin/usuario/' + encodeURIComponent(adminJid) + '/gold';
  const body = JSON.stringify({ idGrupo: '120363000000000000@g.us', valor: 100, operacao: 'remover' });
  const headers = { authorization: 'Bearer ' + adminToken, 'content-type': 'application/json' };
  assert.equal((await fetch(url, { method: 'PATCH', headers, body })).status, 400);
  assert.equal((await fetch(url, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body })).status, 401);
});
