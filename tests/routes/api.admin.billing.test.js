'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { createAdminBillingRouter } = require('../../src/routes/api.admin.billing');
const mainApiRouter = require('../../src/routes/api');

function fixture(t, options = {}) {
  const calls = { overview: 0, payments: [], subscriptions: [], actions: [], overviewRuntime: [], subscriptionRuntime: [] };
  const billingPanel = {
    getOverview: async (now, communityRuntime) => {
      calls.overview += 1;
      calls.overviewRuntime.push({ now, communityRuntime });
      return { pendingPayments: 3, activeSubscriptions: 8, monthlyRevenueCents: 12500 };
    },
    listPayments: async input => {
      calls.payments.push(input);
      return { items: [], page: input.page || 1, total: 0, pages: 1 };
    },
    listSubscriptions: async (input, now, communityRuntime) => {
      calls.subscriptions.push(input);
      calls.subscriptionRuntime.push({ now, communityRuntime });
      return { items: [], includedGroups: [], page: input.page || 1, total: 0, pages: 1 };
    },
  };
  const adminAuth = (req, res, next) => {
    req.admin = { idWhatsApp: 'admin@s.whatsapp.net' };
    return next();
  };
  const app = express();
  app.use(express.json());
  app.use('/api/admin/billing', createAdminBillingRouter({
    adminAuth,
    billingPanel,
    communityRuntime: options.communityRuntime,
    getBotSock: () => options.sock || null,
    handlePanelAdminAction: async (sock, action, requestId) => {
      calls.actions.push({ sock, action, requestId });
      if (options.actionError) throw new Error(options.actionError);
      return { ok: true, action, requestId };
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  const ready = new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = async (path, body = {}) => {
    await ready;
    return fetch('http://127.0.0.1:' + server.address().port + '/api/admin/billing/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  };
  return { calls, request };
}

test('resumo de cobrança é fornecido pela lógica centralizada', async t => {
  const { request, calls } = fixture(t);
  const response = await request('overview');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    pendingPayments: 3,
    activeSubscriptions: 8,
    monthlyRevenueCents: 12500,
  });
  assert.equal(calls.overview, 1);
});

test('listas de pagamentos e assinaturas encaminham filtros à camada de domínio', async t => {
  const { request, calls } = fixture(t);
  const payments = await request('payments', { status: 'pending_review', page: 2 });
  const subscriptions = await request('subscriptions', { plan: 'support', search: 'Grupo' });
  assert.equal(payments.status, 200);
  assert.equal(subscriptions.status, 200);
  assert.deepEqual(calls.payments, [{ status: 'pending_review', page: 2 }]);
  assert.deepEqual(calls.subscriptions, [{ plan: 'support', search: 'Grupo' }]);
});

test('overview e assinaturas recebem a fonte partilhada do Tico VIP Comunidade', async t => {
  const communityRuntime = { listAllCommunitySubscriptions: async () => [] };
  const { request, calls } = fixture(t, { communityRuntime });
  assert.equal((await request('overview')).status, 200);
  assert.equal((await request('subscriptions', { plan: 'community' })).status, 200);
  assert.equal(calls.overviewRuntime.length, 1);
  assert.equal(calls.overviewRuntime[0].communityRuntime, communityRuntime);
  assert.ok(calls.overviewRuntime[0].now instanceof Date);
  assert.equal(calls.subscriptionRuntime.length, 1);
  assert.equal(calls.subscriptionRuntime[0].communityRuntime, communityRuntime);
  assert.ok(calls.subscriptionRuntime[0].now instanceof Date);
});

test('aprovação e recusa usam o socket activo do próprio Tico', async t => {
  const sock = { sendMessage: async () => {} };
  const { request, calls } = fixture(t, { sock });
  const response = await request('payment-action', { requestId: 'tk-ab12cd34', action: 'approve' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, action: 'approve', requestId: 'TK-AB12CD34' });
  assert.equal(calls.actions.length, 1);
  assert.equal(calls.actions[0].sock, sock);
  assert.equal(calls.actions[0].action, 'approve');
});

test('ação de pagamento rejeita código e operação inválidos', async t => {
  const { request, calls } = fixture(t, { sock: { sendMessage: async () => {} } });
  assert.equal((await request('payment-action', { requestId: 'invalid', action: 'approve' })).status, 400);
  assert.equal((await request('payment-action', { requestId: 'TK-AB12CD34', action: 'delete' })).status, 400);
  assert.equal(calls.actions.length, 0);
});

test('ação financeira não é executada quando o Tico está offline', async t => {
  const { request, calls } = fixture(t);
  const response = await request('payment-action', { requestId: 'TK-AB12CD34', action: 'reject' });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /Tico está offline/i);
  assert.equal(calls.actions.length, 0);
});

test('conflito de estado no pagamento é devolvido como HTTP 409', async t => {
  const { request } = fixture(t, {
    sock: { sendMessage: async () => {} },
    actionError: 'Pagamento já ter sido analisado.',
  });
  const response = await request('payment-action', { requestId: 'TK-AB12CD34', action: 'approve' });
  assert.equal(response.status, 409);
});

test('a rota exige que o middleware de autenticação administrativa seja fornecido', () => {
  assert.throws(() => createAdminBillingRouter(), /autenticação administrativa/i);
});

test('rota real /api/admin/billing deixa de responder 404 e exige sessão administrativa', async t => {
  const app = express();
  app.use(express.json());
  app.use('/api', mainApiRouter);
  const server = app.listen(0, '127.0.0.1');
  const ready = new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  await ready;
  const response = await fetch(
    'http://127.0.0.1:' + server.address().port + '/api/admin/billing/overview',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
  );
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /sessão administrativa ausente/i);
});
