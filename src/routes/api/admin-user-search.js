'use strict';

const { AdminDirectoryError, lerBusca } = require('../../services/tico-admin-user-directory');

module.exports = function registrarAdminBusca(router, { directory, adminAuth, ipLimiter, adminLimiter }) {
  router.get('/admin/usuarios/busca',
    (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); return next(); },
    ipLimiter,
    adminAuth,
    adminLimiter,
    async (req, res) => {
      try {
        return res.json(await directory.buscar(lerBusca(req.query)));
      } catch (error) {
        if (error instanceof AdminDirectoryError) return res.status(error.status).json({ error: error.message });
        console.error('[API Admin] Falha ao pesquisar usuários:', error?.name || 'Erro');
        return res.status(500).json({ error: 'Não foi possível pesquisar usuários.' });
      }
    },
  );
};
