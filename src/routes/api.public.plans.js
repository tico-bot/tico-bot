'use strict';

const express = require('express');
const { getPublicCommercialCatalog } = require('../services/tico-billing/public-catalog');

function createPublicPlansRouter() {
  const router = express.Router();
  // O catálogo não depende de login, sessão, socket WhatsApp ou banco de dados.
  router.get('/plans', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json(getPublicCommercialCatalog());
  });
  return router;
}

module.exports = { createPublicPlansRouter };
