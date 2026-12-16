'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-secret-for-profile-bio-route';
process.env.ADMIN_KEY = 'test-admin-key';
process.env.CONTAS_KEY = 'test-contas-key';

const express = require('express');
const jwt = require('jsonwebtoken');
const Usuario = require('../../src/models/Usuario');
const apiRouter = require('../../src/routes/api');

const idWhatsApp = '5511999999999@s.whatsapp.net';
const originalFindOne = Usuario.findOne;
const originalFindOneAndUpdate = Usuario.findOneAndUpdate;
let server;
let baseUrl;
let lastUpdate = null;

Usuario.findOne = () => ({
  select() { return this; },
  async lean() {
    return { idWhatsApp, username: 'profile-user', passwordHash: 'hash', tokenVersion: 0 };
  },
});

Usuario.findOneAndUpdate = (filter, update, options) => {
  lastUpdate = { filter, update, options };
  return {
    select() { return this; },
    async lean() {
      return { bio: update.$set.bio, updatedAt: new Date('2026-12-11T12:00:00.000Z') };
    },
  };
};

test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  baseUrl = 'http://127.0.0.1:' + server.address().port + '/api';
});

test.after(async () => {
  Usuario.findOne = originalFindOne;
  Usuario.findOneAndUpdate = originalFindOneAndUpdate;
  if (server) await new Promise(resolve => server.close(resolve));
});

function token() {
  return jwt.sign({ idWhatsApp, tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1m' });
}

async function patchBio(bio, authToken = token()) {
  return fetch(baseUrl + '/user/bio', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + authToken },
    body: JSON.stringify({ bio }),
  });
}

test('saves a normalized bio only for the authenticated user', async () => {
  lastUpdate = null;
  const response = await patchBio('  Olá   mundo  ');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).bio, 'Olá mundo');
  assert.deepEqual(lastUpdate.filter, { idWhatsApp });
  assert.deepEqual(lastUpdate.update, { $set: { bio: 'Olá mundo' } });
  assert.equal(lastUpdate.options.runValidators, true);
  assert.equal(lastUpdate.options.returnDocument, 'after');
});

test('allows the user to clear their bio', async () => {
  lastUpdate = null;
  const response = await patchBio('   ');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).bio, '');
  assert.deepEqual(lastUpdate.update, { $set: { bio: null } });
});

test('rejects invalid and overlong bios without writing to MongoDB', async () => {
  for (const bio of [null, 42, {}, 'x'.repeat(151)]) {
    lastUpdate = null;
    const response = await patchBio(bio);
    assert.equal(response.status, 400);
    assert.equal(lastUpdate, null);
  }
});

test('rejects unauthenticated bio updates', async () => {
  const response = await patchBio('Minha apresentação', '');
  assert.equal(response.status, 401);
});
