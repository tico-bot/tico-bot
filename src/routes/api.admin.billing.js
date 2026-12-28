'use strict';

const express = require('express');
const billingPanelDefault = require('../handlers/financeiro/painel-admin');
const { handlePanelAdminAction: handlePanelAdminActionDefault } = require('../handlers/financeiro/cobranca');
const communityRuntimeDefault = require('../services/tico-vip-comunidade/runtime');

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function createAdminBillingRouter(options = {}) {
  const router = express.Router();
  const adminAuth = options.adminAuth;
  const billingPanel = options.billingPanel || billingPanelDefault;
  const getBotSock = options.getBotSock || (() => null);
  const handlePanelAdminAction = options.handlePanelAdminAction || handlePanelAdminActionDefault;
  const communityRuntime = options.communityRuntime || communityRuntimeDefault;

  if (typeof adminAuth !== 'function') {
    throw new TypeError('A autenticação administrativa é obrigatória para a cobrança.');
  }
  if (typeof getBotSock !== 'function' || typeof handlePanelAdminAction !== 'function') {
    throw new TypeError('A integração com o Tico Bot é inválida.');
  }

  router.use(adminAuth);

  router.post('/overview', asyncRoute(async (_req, res) => {
    return res.json(await billingPanel.getOverview(new Date(), communityRuntime));
  }));

  router.post('/payments', asyncRoute(async (req, res) => {
    return res.json(await billingPanel.listPayments(req.body || {}));
  }));

  router.post('/subscriptions', asyncRoute(async (req, res) => {
    return res.json(await billingPanel.listSubscriptions(req.body || {}, new Date(), communityRuntime));
  }));

  router.post('/payment-action', asyncRoute(async (req, res) => {
    const requestId = String(req.body?.requestId || '').trim().toUpperCase();
    const action = String(req.body?.action || '').trim();
    if (!/^TK-[A-Z0-9]{8}$/.test(requestId) || !['approve', 'reject', 'resume'].includes(action)) {
      return res.status(400).json({ error: 'Código ou ação de pagamento inválida.' });
    }

    const sock = getBotSock();
    if (!sock || typeof sock.sendMessage !== 'function') {
      return res.status(503).json({ error: 'O Tico está offline; a operação não foi executada.' });
    }

    try {
      const result = await handlePanelAdminAction(sock, action, requestId);
      return res.json(result);
    } catch (error) {
      const conflict = /aguardando conferência|já ter sido analisado|estado actual/i.test(error?.message || '');
      return res.status(conflict ? 409 : 422).json({
        error: error?.message || 'Não foi possível concluir a operação de cobrança.',
      });
    }
  }));

  router.use((error, _req, res, _next) => {
    console.error('[AdminBilling] Falha na operação de cobrança:', error?.message || error);
    return res.status(503).json({ error: 'Não foi possível consultar ou actualizar os dados de cobrança.' });
  });

  return router;
}

module.exports = { createAdminBillingRouter };
