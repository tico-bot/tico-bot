'use strict';
const { avaliarResultadoRemocao } = require('../../handlers/grupo/moderacao/resultados');

module.exports = function registrarAdminMembros(router, {
  Usuario,
  CarteiraGrupo,
  ContratoTrabalho,
  nomeExibicaoSeguro,
  telefoneExibicaoSeguro,
  adminAuth,
}) {
  // ─────────────────────────────────────────────────────────────────────────────
  // POST /api/admin/grupo/:jid/remover-membro
  // Remove um membro de um grupo via bot.
  // Body: { idWhatsApp }
  // ─────────────────────────────────────────────────────────────────────────────
  router.post('/admin/grupo/:jid/remover-membro', adminAuth, async (req, res) => {
    try {
      const jid        = decodeURIComponent(req.params.jid);
      const { idWhatsApp } = req.body || {};

      if (!jid || jid.length > 200)
        return res.status(400).json({ error: 'JID inválido.' });
      if (!idWhatsApp)
        return res.status(400).json({ error: 'idWhatsApp é obrigatório.' });

      const { sock: botSock } = require('../../bot');
      if (!botSock)
        return res.status(503).json({ error: 'Bot não conectado.' });

      const response = await botSock.groupParticipantsUpdate(jid, [idWhatsApp], 'remove');
      if (!avaliarResultadoRemocao(response, [idWhatsApp])[0]?.ok) {
        return res.status(502).json({ error: 'O WhatsApp não confirmou a remoção.' });
      }

      return res.json({ ok: true });
    } catch (err) {
      console.error('[API] POST /admin/grupo/remover-membro:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // POST /api/admin/grupos/sincronizar
  // Força a sincronização e limpeza de grupos inativos ou antigos.
  // ─────────────────────────────────────────────────────────────────────────────
  router.post('/admin/grupos/sincronizar', adminAuth, async (req, res) => {
    try {
      const { rodarAtualizacao } = require('../../scripts/atualizarGrupos');
      const { getBotSock }       = require('../../bot');
      const sock = getBotSock ? getBotSock() : null;

      if (sock) {
        await rodarAtualizacao(sock);
        return res.json({ ok: true, mensagem: 'Sincronização e limpeza executadas com sucesso via WhatsApp.' });
      } else {
        const CarteiraGrupoModel = require('../../models/CarteiraGrupo');
        const GrupoConfigModel   = require('../../models/GrupoConfig');
        const resCarteira = await CarteiraGrupoModel.deleteMany({ idGrupo: { $not: /@g\.us$/ } });
        const resConfig   = await GrupoConfigModel.deleteMany({ idGrupo: { $not: /@g\.us$/ } });
        return res.json({
          ok: true,
          mensagem: 'Socket offline. Limpeza de JIDs inválidos concluída no MongoDB.',
          carteirasRemovidas: resCarteira.deletedCount,
          configsRemovidas: resConfig.deletedCount,
        });
      }
    } catch (err) {
      console.error('[API] POST /admin/grupos/sincronizar:', err);
      return res.status(500).json({ error: 'Erro ao sincronizar grupos: ' + err.message });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // POST /api/admin/broadcast
  // Envia mensagem para todos os grupos ativos.
  // Body: { mensagem }
  // ─────────────────────────────────────────────────────────────────────────────
  router.post('/admin/broadcast', adminAuth, async (req, res) => {
    try {
      const { mensagem } = req.body || {};
      if (!mensagem || typeof mensagem !== 'string' || !mensagem.trim())
        return res.status(400).json({ error: 'mensagem é obrigatória.' });
      if (mensagem.length > 4000)
        return res.status(400).json({ error: 'Mensagem muito longa (máx 4000 caracteres).' });

      const { sock: botSock } = require('../../bot');
      if (!botSock)
        return res.status(503).json({ error: 'Bot não conectado.' });

      const grupos = await CarteiraGrupo.distinct('idGrupo');
      let enviados = 0, falhas = 0;

      for (const jid of grupos) {
        try {
          await botSock.sendMessage(jid, { text: mensagem.trim() });
          enviados++;
          await new Promise(r => setTimeout(r, 500));
        } catch { falhas++; }
      }

      return res.json({ ok: true, enviados, falhas });
    } catch (err) {
      console.error('[API] POST /admin/broadcast:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/admin/grupo/:jid/export
  // Exporta todos os dados de um grupo em JSON.
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/admin/grupo/:jid/export', adminAuth, async (req, res) => {
    try {
      const jid = decodeURIComponent(req.params.jid);
      if (!jid || jid.length > 200) return res.status(400).json({ error: 'JID inválido.' });

      const membros = await CarteiraGrupo.find({ idGrupo: jid }).lean();
      if (!membros.length) return res.status(404).json({ error: 'Nenhum dado encontrado para esse grupo.' });

      const jids = membros.map(m => m.idWhatsApp);
      const usuarios = await Usuario.find({ idWhatsApp: { $in: jids } })
        .select('idWhatsApp nome displayName username telefone warnings banido')
        .lean();
      const usuariosMap = Object.fromEntries(usuarios.map(u => [u.idWhatsApp, u]));

      const contratosClt = await ContratoTrabalho.find({
        idGrupo: jid,
        funcionarioAliases: { $in: jids },
        status: 'ativo',
      }).select('funcionarioJid funcionarioAliases cargo empresaNome').lean();
      const empregoCltPorJid = new Map();
      for (const contrato of contratosClt) {
        for (const identidade of contrato.funcionarioAliases || [contrato.funcionarioJid]) {
          empregoCltPorJid.set(identidade, contrato.cargo + ' — ' + contrato.empresaNome);
        }
      }

      const dados = membros.map(m => {
        const u = usuariosMap[m.idWhatsApp] || {};
        return {
          idWhatsApp:   m.idWhatsApp,
          nome:         nomeExibicaoSeguro({ ...m, ...u }, m.idWhatsApp),
          telefone:     telefoneExibicaoSeguro(u, m.idWhatsApp),
          xp:           m.xp       ?? 0,
          level:        m.level    ?? 1,
          gold:         m.gold     ?? 0,
          mensagens:    m.mensagens ?? 0,
          empregoAtual: empregoCltPorJid.get(m.idWhatsApp) || m.empregoAtual || null,
          banido:       !!u.banido,
        };
      });

      return res.json({
        idGrupo:     jid,
        exportadoEm: new Date(),
        totalMembros: dados.length,
        membros:      dados,
      });
    } catch (err) {
      console.error('[API] GET /admin/grupo/:jid/export:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
