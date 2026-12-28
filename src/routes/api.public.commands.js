'use strict';

const express = require('express');
const { getPublicCommandCatalog } = require('../services/tico-commands/public-catalog');

function createPublicCommandsRouter() {
  const router = express.Router();
  // Apenas metadados editoriais estáticos; nenhuma autenticação/banco/socket.
  router.get('/commands', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json(getPublicCommandCatalog());
  });
  return router;
}

module.exports = { createPublicCommandsRouter };
