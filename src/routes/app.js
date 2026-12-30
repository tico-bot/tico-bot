'use strict';

const express = require('express');
const { invalidateGroupAccessCache } = require('../services/tico-group-access-policy');

function createApp({ getBotSock, getConnection }) {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(require('../services/tico-security/cors').corsMiddleware);

  const ordinaryJson = express.json({ limit: '1mb' });
  app.use((req,res,next) => {
    // Apenas upload do Studio possui parser próprio, após autenticação e limite de concorrência.
    if (req.method === 'POST' && /^\/api\/studio\/render\/?$/i.test(req.path)) return next();
    return ordinaryJson(req,res,next);
  });

  const { createInternalBotRouter } = require('./internal-bot');
  app.use('/internal/bot', createInternalBotRouter({
    getBotSock,
    synchronizeGroups: async sock => {
      const { rodarAtualizacao } = require('../scripts/atualizarGrupos');
      await rodarAtualizacao(sock, { forceFresh: true });
    },
    invalidateGroupConfigCache: jid => {
      require('../router').invalidateGrupoConfigCache(jid);
      invalidateGroupAccessCache(jid);
    },
    setWelcome: (jid, text) => require('../handlers/grupo').setBemVindo(jid, text),
  }));

  app.use('/api/public/status', require('./public-status')({ getBotSock, getConnection }));

  app.get('/', (req, res) => res.send('Bot Online!'));

  try {
    const apiRouter = require('./api');
    app.use('/api', apiRouter);
    console.log('✅ API router carregado com sucesso');
  } catch (err) {
    console.error('❌ ERRO AO CARREGAR API ROUTER:', err);
  }

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Rota não encontrada.' });
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Corpo da requisição muito grande.' });
    }
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'JSON inválido no corpo da requisição.' });
    }
    console.error('[Servidor Web] Erro não tratado:', err);
    return res.status(500).json({ error: 'Erro interno do servidor.' });
  });

  return app;
}

module.exports = { createApp };
