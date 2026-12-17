'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const billingPanel = require('../../src/handlers/financeiro/painel-admin');
const { createInternalBotRouter } = require('../../src/routes/internal-bot');

const SECRET = 'internal-billing-test-secret-with-more-than-32-characters';
const originalSecret = process.env.BOT_BRIDGE_SECRET;
const originalOverview = billingPanel.getOverview;
const originalPayments = billingPanel.listPayments;
const originalSubscriptions = billingPanel.listSubscriptions;

let server;
let baseUrl;
let overviewCalls = 0;
let paymentFilters = null;

function signedHeaders(pathname, body = {}, nonce = crypto.randomBytes(18).toString('base64url')) {
  const timestamp = String(Date.now());
  const serialized = JSON.stringify(body);
  const hash = crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
  const canonical = [timestamp, nonce, 'POST', pathname, hash].join('\n');
  const signature = crypto.createHmac('sha256', SECRET).update(canonical, 'utf8').digest('hex');
  return {
    'Content-Type': 'application/json',
    'X-Tico-Timestamp': timestamp,
    'X-Tico-Nonce': nonce,
    'X-Tico-Signature': signature,
  };
}

test.before(async () => {
  process.env.BOT_BRIDGE_SECRET = SECRET;
  billingPanel.getOverview = async () => {
    overviewCalls += 1;
    return { pendingPayments: 4 };
  };
  billingPanel.listPayments = async filters => {
    paymentFilters = filters;
    return { items: [], total: 0 };
  };
  billingPanel.listSubscriptions = async () => ({ items: [], includedGroups: [] });

  const app = express();
  app.use(express.json());
  app.use('/internal/bot', createInternalBotRouter({ getBotSock: () => null }));
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  baseUrl = 'http://127.0.0.1:' + server.address().port + '/internal/bot';
});

test.after(async () => {
  billingPanel.getOverview = originalOverview;
  billingPanel.listPayments = originalPayments;
  billingPanel.listSubscriptions = originalSubscriptions;
  if (originalSecret === undefined) delete process.env.BOT_BRIDGE_SECRET;
  else process.env.BOT_BRIDGE_SECRET = originalSecret;
  if (server) await new Promise(resolve => server.close(resolve));
});

async function post(endpoint, body = {}, headers = {}) {
  return fetch(baseUrl + endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('os endpoints de cobrança rejeitam chamadas sem assinatura', async () => {
  const response = await post('/billing/overview');
  assert.equal(response.status, 401);
  assert.equal(overviewCalls, 0);
});

test('o resumo só é devolvido com HMAC válido e o nonce não pode ser reutilizado', async () => {
  const pathname = '/internal/bot/billing/overview';
  const headers = signedHeaders(pathname);
  const response = await post('/billing/overview', {}, headers);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { pendingPayments: 4 });
  assert.equal(overviewCalls, 1);

  const replay = await post('/billing/overview', {}, headers);
  assert.equal(replay.status, 401);
  assert.equal(overviewCalls, 1);
});

test('a listagem de pagamentos encaminha os filtros depois da validação HMAC', async () => {
  const body = { status: 'pending_review', kind: 'transfer', search: 'TK-123' };
  const response = await post(
    '/billing/payments',
    body,
    signedHeaders('/internal/bot/billing/payments', body)
  );
  assert.equal(response.status, 200);
  assert.deepEqual(paymentFilters, body);
});

test('o painel não aprova pagamentos quando o bot está offline', async () => {
  const body = { requestId: 'TK-A1B2C3D4', action: 'approve' };
  const response = await post(
    '/billing/payment-action',
    body,
    signedHeaders('/internal/bot/billing/payment-action', body)
  );
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /offline/);
});
