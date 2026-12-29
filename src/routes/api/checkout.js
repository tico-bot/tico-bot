'use strict';

const express = require('express');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { createCheckoutService, CheckoutError, GroupPanelError } = require('../../services/tico-billing/checkout');
const { normalizarJidUsuario } = require('../../utils/identity');

function createCheckoutRouter({ auth, accountAuth, Usuario, getBotSock, service: suppliedService }) {
  const router = express.Router();
  const service = suppliedService || createCheckoutService({ getBotSock });
  const run = fn => async (req, res, next) => {
    try { await fn(req, res, next); }
    catch (error) {
      if (error instanceof CheckoutError || error instanceof GroupPanelError) {
        return res.status(error.status).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
      }
      // Never log invitation URLs, identity mappings, payment keys or Mongo query details.
      console.warn('[Checkout] Operação temporariamente indisponível.');
      return res.status(503).json({ error: 'Contratação temporariamente indisponível. Tente novamente.' });
    }
  };
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  router.use(auth);
  router.use((req, res, next) => {
    if (!req.user?.idWhatsApp || req.user.tokenType !== undefined) {
      return res.status(403).json({ error: 'Entre com sua conta para contratar.', code: 'ACCOUNT_REQUIRED' });
    }
    return next();
  });
  router.use(accountAuth);
  router.use(rateLimit({
    windowMs: 60000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
    keyGenerator: req => normalizarJidUsuario(req.user?.idWhatsApp) || ipKeyGenerator(req.ip || '0.0.0.0'),
    message: { error: 'Muitas solicitações. Aguarde um minuto.' },
  }));
  router.use(run(async (req, res, next) => {
    const account = await Usuario.findOne({ idWhatsApp: req.user.idWhatsApp })
      .select('idWhatsApp nome username passwordHash tokenVersion banido').lean();
    if (!account || account.banido || !account.username || !account.passwordHash
      || Number(account.tokenVersion || 0) !== Number(req.user.tokenVersion || 0)) {
      return res.status(403).json({ error: 'Esta conta não possui acesso à contratação.', code: 'ACCOUNT_REQUIRED' });
    }
    req.checkoutAccount = account;
    next();
  }));
  router.get('/context', run(async (req, res) => res.json(await service.context(req.checkoutAccount))));
  router.post('/orders', run(async (req, res) => {
    const result = await service.create(req.checkoutAccount, req.body);
    res.status(result.created ? 201 : 200).json({ order: result.order });
  }));
  router.get('/subscriptions', run(async (req, res) => res.json(await service.subscriptions(req.checkoutAccount))));
  router.get('/history', run(async (req, res) => res.json(await service.history(req.checkoutAccount, req.query))));
  for (const [path, method] of [['/renewals', 'renew'], ['/transfers', 'transfer']]) {
    router.post(path, run(async (req, res) => {
      const result = await service[method](req.checkoutAccount, req.body);
      res.status(result.created ? 201 : 200).json({ order: result.order });
    }));
  }
  router.get('/orders/:requestId/contract', run(async (req, res) => {
    res.json(await service.getContract(req.checkoutAccount, req.params.requestId));
  }));
  router.get('/orders/:requestId', run(async (req, res) => {
    res.json({ order: await service.getOrder(req.checkoutAccount, req.params.requestId) });
  }));
  router.post('/orders/:requestId/report-paid', run(async (req, res) => {
    res.json({ order: await service.report(req.checkoutAccount, req.params.requestId) });
  }));
  router.post('/orders/:requestId/cancel', run(async (req, res) => {
    res.json({ order: await service.cancel(req.checkoutAccount, req.params.requestId) });
  }));
  return router;
}

module.exports = { createCheckoutRouter };
