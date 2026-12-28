'use strict';

module.exports = function registrarAdminAuditoria(router, {
  Usuario,
  CarteiraGrupo,
  resolveDisplayName,
  listarIncidentesAuditoria,
  obterEventosAuditoria,
  parseTimelineLimit,
  parseTimelineCursor,
  resolverIdWhatsApp,
  adminAuth,
}) {
  // ─────────────────────────────────────────────────────────────────────────────
  // AUDITORIA ANTI-LINK — consulta administrativa, sem mutações.
  // Os serializers devolvem apenas campos operacionais allowlisted.
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/admin/anti-link-audit/incidentes', adminAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store, private');
    try {
      const BotLog = require('../../models/BotLog');
      if (BotLog.db?.readyState !== 1) {
        return res.status(503).json({ error: 'A auditoria está temporariamente indisponível.' });
      }
      const resultado = await listarIncidentesAuditoria(BotLog, req.query || {});
      return res.json(resultado);
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) {
        return res.status(400).json({ error: error.message });
      }
      console.error('[API AntiLinkAudit] GET incidentes:', error?.stack || error);
      return res.status(500).json({ error: 'Não foi possível consultar os incidentes da auditoria.' });
    }
  });

  router.get('/admin/anti-link-audit/incidentes/:incidenteId', adminAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store, private');
    try {
      const BotLog = require('../../models/BotLog');
      if (BotLog.db?.readyState !== 1) {
        return res.status(503).json({ error: 'A auditoria está temporariamente indisponível.' });
      }
      const limite = parseTimelineLimit(req.query || {});
      const cursor = parseTimelineCursor(req.query || {});
      const incidenteId = String(req.params.incidenteId || '');
      const resultado = await obterEventosAuditoria(BotLog, { incidenteId, limite, cursor });
      if (!resultado.total) {
        return res.status(404).json({ error: 'Incidente de auditoria não encontrado.' });
      }
      return res.json({ incidenteId, ...resultado });
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) {
        return res.status(400).json({ error: error.message });
      }
      console.error('[API AntiLinkAudit] GET incidente:', error?.stack || error);
      return res.status(500).json({ error: 'Não foi possível consultar a linha temporal do incidente.' });
    }
  });

  router.get('/admin/anti-link-audit/correlacao/:correlacaoId', adminAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store, private');
    try {
      const BotLog = require('../../models/BotLog');
      if (BotLog.db?.readyState !== 1) {
        return res.status(503).json({ error: 'A auditoria está temporariamente indisponível.' });
      }
      const limite = parseTimelineLimit(req.query || {});
      const cursor = parseTimelineCursor(req.query || {});
      const correlacaoId = String(req.params.correlacaoId || '');
      const resultado = await obterEventosAuditoria(BotLog, { correlacaoId, limite, cursor });
      if (!resultado.total) {
        return res.status(404).json({ error: 'Correlação de auditoria não encontrada.' });
      }
      return res.json({ correlacaoId, ...resultado });
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) {
        return res.status(400).json({ error: error.message });
      }
      console.error('[API AntiLinkAudit] GET correlação:', error?.stack || error);
      return res.status(500).json({ error: 'Não foi possível consultar a correlação da auditoria.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/admin/logs
  // Retorna logs do bot com paginação, filtro por tipo e busca por texto.
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/admin/logs', adminAuth, async (req, res) => {
    try {
      const BotLog = require('../../models/BotLog');

      const pagina = Math.max(1, parseInt(req.query.pagina, 10) || 1);
      const limite = Math.max(1, Math.min(parseInt(req.query.limite, 10) || 50, 100));
      const tipo = String(req.query.tipo || '').trim().toLowerCase();
      const busca = String(req.query.busca || '').trim().slice(0, 120);
      if (tipo && !['cmd', 'erro', 'warn', 'info'].includes(tipo)) {
        return res.status(400).json({ error: 'Tipo de log inválido.' });
      }

      const filtro = {};
      if (tipo) filtro.tipo = tipo;
      if (busca) {
        const re = new RegExp(busca.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        filtro.$or = [
          { comando:  re },
          { mensagem: re },
          { detalhe:  re },
          { usuario:  re },
          { grupo:    re },
        ];
      }

      const [logs, total] = await Promise.all([
        BotLog.find(filtro)
          .select('tipo mensagem comando detalhe usuario grupo origem timestamp')
          .sort({ timestamp: -1, _id: -1 })
          .skip((pagina - 1) * limite)
          .limit(limite)
          .lean(),
        BotLog.countDocuments(filtro),
      ]);

      return res.json({ logs, total });
    } catch (err) {
      console.error('[API] GET /admin/logs:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/admin/economia
  // Retorna dados agregados da economia global com rankings de gold, xp e mensagens
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/admin/economia', adminAuth, async (req, res) => {
    try {
      const matchGrupoValido = { $match: { idGrupo: { $regex: /@g\.us$/ } } };

      const [agregacao, topGoldRaw, topXpRaw, topMsgsRaw] = await Promise.all([
        CarteiraGrupo.aggregate([
          matchGrupoValido,
          {
            $group: {
              _id: null,
              totalGold:   { $sum: '$gold' },
              totalXp:     { $sum: '$xp' },
              totalContas: { $sum: 1 },
            }
          }
        ]),
        CarteiraGrupo.aggregate([
          matchGrupoValido,
          { $group: { _id: '$idWhatsApp', gold: { $sum: '$gold' }, xp: { $sum: '$xp' } } },
          { $sort: { gold: -1 } },
          { $limit: 10 },
        ]),
        CarteiraGrupo.aggregate([
          matchGrupoValido,
          { $group: { _id: '$idWhatsApp', xp: { $sum: '$xp' }, gold: { $sum: '$gold' } } },
          { $sort: { xp: -1 } },
          { $limit: 10 },
        ]),
        CarteiraGrupo.aggregate([
          matchGrupoValido,
          { $group: { _id: '$idWhatsApp', mensagens: { $sum: '$mensagens' } } },
          { $sort: { mensagens: -1 } },
          { $limit: 10 },
        ]),
      ]);

      const dados = agregacao[0] || { totalGold: 0, totalXp: 0, totalContas: 0 };

      // Enriquece rankings com nomes dos usuários
      const todosJids = [...topGoldRaw, ...topXpRaw, ...topMsgsRaw]
        .map(m => m._id)
        .filter(Boolean);

      const usuariosMap = {};
      if (todosJids.length) {
        const usuarios = await Usuario.find({ idWhatsApp: { $in: todosJids } })
          .select('idWhatsApp nome telefone')
          .lean();
        for (const u of usuarios) usuariosMap[u.idWhatsApp] = u;
      }

      const enriquecer = async lista => Promise.all(lista.map(async m => {
        const u = usuariosMap[m._id] || {};
        const nome = await resolveDisplayName(m._id, null, {}, {
          preferredName: u.displayName || u.nome || u.username,
          fallback: 'Anônimo',
        });
        return {
          idWhatsApp: m._id,
          nome,
          gold: m.gold ?? 0,
          xp: m.xp ?? 0,
          mensagens: m.mensagens ?? 0,
        };
      }));;

      const totalUsuariosComGold = await CarteiraGrupo
        .distinct('idWhatsApp', { idGrupo: { $regex: /@g\.us$/ }, gold: { $gt: 0 } })
        .then(r => r.length);

      const mediaGold = totalUsuariosComGold > 0
        ? Math.round(dados.totalGold / totalUsuariosComGold)
        : 0;

      return res.json({
        totalGold:            dados.totalGold,
        totalXp:              dados.totalXp,
        mediaGold,
        totalUsuariosComGold,
        topGold:  await enriquecer(topGoldRaw),
        topXp:    await enriquecer(topXpRaw),
        topMsgs:  await enriquecer(topMsgsRaw),
      });
    } catch (err) {
      console.error('[API] GET /admin/economia:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // DELETE /api/admin/usuario/:idWhatsApp/gold/reset-grupo
  // Zera o gold de um usuário em um grupo específico.
  // Body: { idGrupo }
  // ─────────────────────────────────────────────────────────────────────────────
  router.post('/admin/usuario/gold/reset-grupo', adminAuth, async (req, res) => {
    try {
      const { idWhatsApp: idRaw, idGrupo } = req.body || {};

      if (!idRaw)
        return res.status(400).json({ error: 'idWhatsApp é obrigatório.' });
      if (!idGrupo)
        return res.status(400).json({ error: 'idGrupo é obrigatório.' });

      const idWhatsApp = await resolverIdWhatsApp(idRaw, idGrupo);
      if (!idWhatsApp) return res.status(400).json({ error: 'Identificador inválido.' });

      const resultado = await CarteiraGrupo.updateOne(
        { idWhatsApp, idGrupo },
        { $set: { gold: 0 } }
      );

      if (!resultado.matchedCount)
        return res.status(404).json({ error: 'Carteira não encontrada.' });

      return res.json({ ok: true });
    } catch (err) {
      console.error('[API] POST /admin/usuario/gold/reset-grupo:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
