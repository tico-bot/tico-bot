'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'magic-link-test-secret-with-sufficient-length-2026';

const express = require('express');
const AuthToken = require('../models/AuthToken');
const apiRouter = require('./api');

const originalFindOne = AuthToken.findOne;
let registroAtivo = null;
let ultimaConsulta = null;
let server;
let baseUrl;

AuthToken.findOne = query => {
  ultimaConsulta = query;
  return {
    select() { return this; },
    async lean() { return registroAtivo; },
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
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
  AuthToken.findOne = originalFindOne;
  if (server) await new Promise(resolve => server.close(resolve));
});

test('atalho curto redireciona para o perfil e mantém a API de origem', async () => {
  const code = 'aBcD_123-xyz';
  registroAtivo = {
    token: 'token-temporario-de-teste',
    apiUrl: 'https://quiet-river.trycloudflare.com/api',
  };

  const response = await fetch(`${baseUrl}/q/${code}`, { redirect: 'manual' });
  assert.equal(response.status, 302);

  const destino = new URL(response.headers.get('location'));
  assert.equal(destino.origin, 'https://tico-bot.github.io');
  assert.equal(destino.pathname, '/tico-bot-site/perfil.html');
  assert.equal(destino.searchParams.get('token'), registroAtivo.token);
  assert.equal(destino.searchParams.get('api'), registroAtivo.apiUrl);

  assert.equal(
    ultimaConsulta.shortCodeHash,
    crypto.createHash('sha256').update(code).digest('hex'),
    'a API deve consultar somente o hash do código curto',
  );
  assert.equal(ultimaConsulta.usado, false);
  assert.ok(ultimaConsulta.expiresAt.$gt instanceof Date);
  assert.equal(response.headers.get('cache-control'), 'no-store, no-cache, must-revalidate, private');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.match(response.headers.get('x-robots-tag'), /noindex/);
});

test('código curto inválido é recusado antes da consulta ao banco', async () => {
  ultimaConsulta = null;
  const response = await fetch(`${baseUrl}/q/codigo-invalido`);
  assert.equal(response.status, 410);
  assert.equal(ultimaConsulta, null);
});

test('atalho inexistente, expirado ou já utilizado não revela dados de autenticação', async () => {
  registroAtivo = null;
  const response = await fetch(`${baseUrl}/q/aBcD_123-xyz`);
  assert.equal(response.status, 410);
  assert.deepEqual(await response.json(), {
    error: 'Este link é inválido, expirou ou já foi utilizado.',
  });
});

test('atalho não redireciona para uma API fora de HTTPS ou com origem inválida', async () => {
  registroAtivo = {
    token: 'token-temporario-de-teste',
    apiUrl: 'http://evil.example/api',
  };
  const response = await fetch(`${baseUrl}/q/aBcD_123-xyz`, { redirect: 'manual' });
  assert.equal(response.status, 410);
});
