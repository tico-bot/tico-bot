'use strict';

const { adminEconomyRoute } = require('../../services/tico-admin-economy');

module.exports = function registrarAdminSaldos(router, {
  Usuario,
  normalizarJidUsuario,
  mapParaObjeto,
  resolverIdentidadesUsuario,
  adminAuth,
}) {
  // ─────────────────────────────────────────────────────────────────────────────
  // DELETE /api/admin/warn/:idWhatsApp?grupo=xxx
  // ─────────────────────────────────────────────────────────────────────────────
  router.delete('/admin/warn/:idWhatsApp', adminAuth, async (req, res) => {
    try {
      const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
      const { grupo }      = req.query;

      const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
      if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });
      const jidNorm = jidsBusca[0];

      const usuarios = await Usuario.find({ idWhatsApp: { $in: jidsBusca } });
      if (!usuarios.length)
        return res.status(404).json({ error: 'Perfil não encontrado.' });

      for (const usuario of usuarios) {
        const warns = mapParaObjeto(usuario.warnings);
        if (grupo) {
          const atual = Number(warns[grupo] || 0);
          if (atual <= 1) delete warns[grupo];
          else warns[grupo] = atual - 1;
        } else {
          for (const k of Object.keys(warns)) delete warns[k];
        }
        usuario.warnings = new Map(Object.entries(warns));
        await usuario.save();
      }

      return res.json({ ok: true, warns: mapParaObjeto(usuarios[0].warnings) });
    } catch (err) {
      console.error('[API] DELETE /admin/warn/:id:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // PATCH /api/admin/usuario/:idWhatsApp/ban
  // ─────────────────────────────────────────────────────────────────────────────
  router.patch('/admin/usuario/:idWhatsApp/ban', adminAuth, async (req, res) => {
    try {
      const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
      const { banido }     = req.body || {};

      if (typeof banido !== 'boolean')
        return res.status(400).json({ error: '"banido" deve ser true ou false.' });

      const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
      if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });
      const jidNorm = jidsBusca[0];

      if (banido) {
        const ator = normalizarJidUsuario(req.admin?.idWhatsApp);
        if (ator && jidsBusca.includes(ator)) {
          return res.status(403).json({ error: 'Não é permitido banir a própria conta administrativa.' });
        }
        const perfis = await Usuario.find({ idWhatsApp: { $in: jidsBusca } }).select('idWhatsApp role').lean();
        if (perfis.some(perfil => perfil.role === 'admin')) {
          return res.status(403).json({ error: 'Não é permitido banir uma conta administrativa.' });
        }
      }
      const result = await Usuario.updateMany(
        {
          idWhatsApp: { $in: jidsBusca },
          // Impede o bloqueio mesmo se o cargo mudar durante a operação.
          ...(banido ? { role: { $ne: 'admin' } } : {}),
        },
        { $set: { banido } }
      );

      if (!result.matchedCount) return res.status(404).json({ error: 'Usuário não encontrado.' });

      return res.json({ ok: true, idWhatsApp: jidNorm, banido });
    } catch (err) {
      console.error('[API] PATCH /admin/usuario/ban:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // PATCH /api/admin/usuario/:idWhatsApp/gold
  // Dá ou remove gold de um usuário em um grupo específico.
  // ─────────────────────────────────────────────────────────────────────────────
  router.patch('/admin/usuario/:idWhatsApp/gold', adminAuth,
    adminEconomyRoute('remove', req => ({ ...req.body, idWhatsApp: req.params.idWhatsApp })));
  router.delete('/admin/usuario/:idWhatsApp/gold/reset', adminAuth,
    adminEconomyRoute('reset-user', req => ({ ...req.body, idWhatsApp: req.params.idWhatsApp })));
  router.post('/admin/gold/transferir', adminAuth, adminEconomyRoute('transfer'));
};
