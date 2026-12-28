'use strict';

module.exports = function registrarAdminGrupos(router, {
  Usuario,
  CarteiraGrupo,
  resolveIdentityMappings,
  nomeExibicaoSeguro,
  telefoneExibicaoSeguro,
  adminAuth,
}) {
  // ─────────────────────────────────────────────────────────────────────────────
  // PATCH /api/admin/grupo/:jid/config
  // ─────────────────────────────────────────────────────────────────────────────
  const CAMPOS_CONFIG_BOOL = ['xpAtivo', 'antiLink', 'boasVindas', 'botAtivo'];
  const CAMPOS_CONFIG_DIRETOS_BOOL = [
    'antiLinkGp', 'antiPalavraAtivo', 'antiVideoAtivo', 'antiImgAtivo',
    'antiAudioAtivo', 'antiDocAtivo', 'antiContatoAtivo', 'antiStickerAtivo',
    'antiLocAtivo', 'antiCatalogoAtivo', 'antiStatusGrupoAtivo',
    'slowModeAtivo', 'antiFloodAtivo',
  ];
  const PLANOS_ACESSO_MANUAL = ['automatico', 'vip'];
  const MODOS_INTERFACE_VALIDOS = ['interativo'];
  const { isValidGroupPrefix, setGroupPrefix } = require('../../utils/prefixos');

  router.patch('/admin/grupo/:jid/config', adminAuth, async (req, res) => {
    try {
      const jid    = decodeURIComponent(req.params.jid);
      if (!jid || jid.length > 200) return res.status(400).json({ error: 'JID inválido.' });
      const campos = req.body || {};
      const chaves = Object.keys(campos);

      if (!chaves.length) return res.status(400).json({ error: 'Nenhum campo enviado.' });

      const update = {};
      const syncCampos = {};
      for (const campo of chaves) {
        if (campo === 'prefixo') {
          if (!isValidGroupPrefix(campos[campo]))
            return res.status(400).json({ error: `Prefixo inválido. Use um número ou símbolo.` });
          update['config.prefixo'] = campos[campo];
        } else if (campo === 'modoInterface') {
          if (!MODOS_INTERFACE_VALIDOS.includes(campos[campo]))
            return res.status(400).json({ error: 'O modo tradicional foi removido. Apenas o modo interativo está disponível.' });
          syncCampos.modoInterface = campos[campo];
        } else if (CAMPOS_CONFIG_BOOL.includes(campo)) {
          if (typeof campos[campo] !== 'boolean')
            return res.status(400).json({ error: `"${campo}" deve ser true ou false.` });
          update[`config.${campo}`] = campos[campo];
        } else if (CAMPOS_CONFIG_DIRETOS_BOOL.includes(campo)) {
          if (typeof campos[campo] !== 'boolean')
            return res.status(400).json({ error: `"${campo}" deve ser true ou false.` });
          syncCampos[campo] = campos[campo];
        } else if (campo === 'planoAcessoManual') {
          if (!PLANOS_ACESSO_MANUAL.includes(campos[campo]))
            return res.status(400).json({ error: 'Plano de acesso inválido.' });
          syncCampos.planoAcessoManual = campos[campo];
        } else {
          return res.status(400).json({ error: `Campo desconhecido: ${campo}` });
        }
      }

      if (Object.hasOwn(update, 'config.prefixo')) await setGroupPrefix(jid, update['config.prefixo']);
      if (Object.keys(update).length) {
        await CarteiraGrupo.updateMany({ idGrupo: jid }, { $set: update });
      }

      // GrupoConfig é a fonte oficial das preferências lidas pelo roteador do bot.
      const GrupoConfig = require('../../models/GrupoConfig');
      if ('config.botAtivo'   in update) syncCampos.botAtivo   = update['config.botAtivo'];
      if ('config.antiLink'   in update) syncCampos.antiLink   = update['config.antiLink'];
      if ('config.xpAtivo'    in update) syncCampos.xpAtivo    = update['config.xpAtivo'];
      if ('config.boasVindas' in update) syncCampos.boasVindas = update['config.boasVindas'];

      if (Object.keys(syncCampos).length) {
        await GrupoConfig.findOneAndUpdate(
          { idGrupo: jid },
          { $set: syncCampos },
          { upsert: true, setDefaultsOnInsert: true, runValidators: true }
        );
        try { require('../../router').invalidateGrupoConfigCache(jid); } catch {}
        if (Object.prototype.hasOwnProperty.call(syncCampos, 'planoAcessoManual')) {
          try { require('../../services/tico-group-access-policy').invalidateGroupAccessCache(jid); } catch (cacheError) {
            console.warn('[API] Cache de acesso do grupo não pôde ser invalidado:', cacheError?.message || cacheError);
          }
        }
      }

      return res.json({ ok: true });
    } catch (err) {
      console.error('[API] PATCH /admin/grupo/config:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // PATCH /api/admin/grupo/:jid/nome
  // ─────────────────────────────────────────────────────────────────────────────
  const MAX_NOME_GRUPO = 80;

  router.patch('/admin/grupo/:jid/nome', adminAuth, async (req, res) => {
    try {
      const jid  = decodeURIComponent(req.params.jid);
      if (!jid || jid.length > 200) return res.status(400).json({ error: 'JID inválido.' });
      const nome = typeof req.body?.nome === 'string' ? req.body.nome.trim() : '';

      if (!nome) return res.status(400).json({ error: 'Nome não pode ser vazio.' });
      if (nome.length > MAX_NOME_GRUPO)
        return res.status(400).json({ error: `Nome muito longo (máx ${MAX_NOME_GRUPO} caracteres).` });

      const resultado = await CarteiraGrupo.updateMany(
        { idGrupo: jid },
        { $set: { nomeCustom: nome } }
      );

      if (!resultado.matchedCount)
        return res.status(404).json({ error: 'Nenhum registro encontrado para esse grupo.' });

      return res.json({ ok: true, jid, nome });
    } catch (err) {
      console.error('[API] PATCH /admin/grupo/nome:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // PUT /api/admin/grupo/:jid/mensagens
  // ─────────────────────────────────────────────────────────────────────────────
  const MAX_MSG = 5000;

  router.put('/admin/grupo/:jid/mensagens', adminAuth, async (req, res) => {
    try {
      const jid = decodeURIComponent(req.params.jid);
      if (!jid || jid.length > 200) return res.status(400).json({ error: 'JID inválido.' });
      const { boasVindas, regras } = req.body || {};

      if (boasVindas != null && typeof boasVindas !== 'string')
        return res.status(400).json({ error: 'boasVindas deve ser texto.' });
      if (regras != null && typeof regras !== 'string')
        return res.status(400).json({ error: 'regras deve ser texto.' });
      if ((boasVindas?.length || 0) > MAX_MSG || (regras?.length || 0) > MAX_MSG)
        return res.status(400).json({ error: `Máximo de ${MAX_MSG} caracteres por mensagem.` });

      // Atualiza em memória no bot (fonte real de verdade para boas-vindas)
      try {
        const grupoHandler = require('../../handlers/grupo');
        if (typeof grupoHandler.setBemVindo === 'function') {
          grupoHandler.setBemVindo(jid, boasVindas || '');
        }
      } catch (e) {
        console.warn('[Admin] Não foi possível atualizar bemVindoGroups em memória:', e.message);
      }

      // Persiste no MongoDB como cache (best-effort, não bloqueia)
      CarteiraGrupo.updateMany(
        { idGrupo: jid },
        { $set: { 'mensagens.boasVindas': boasVindas ?? '', 'mensagens.regras': regras ?? '' } }
      ).catch(e => console.warn('[Admin] Erro ao persistir mensagens no MongoDB:', e.message));

      return res.json({ ok: true });
    } catch (err) {
      console.error('[API] PUT /admin/grupo/mensagens:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/admin/grupo/:jid/gold-ranking
  // Retorna o ranking de gold dos membros de um grupo específico (top 20).
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/admin/grupo/:jid/gold-ranking', adminAuth, async (req, res) => {
    try {
      const jid   = decodeURIComponent(req.params.jid);
      if (!jid || jid.length > 200) return res.status(400).json({ error: 'JID inválido.' });
      const limit = Math.min(parseInt(req.query.limit, 10) || 20, 50);

      const membros = await CarteiraGrupo
        .find({ idGrupo: jid, gold: { $gt: 0 } })
        .sort({ gold: -1 })
        .limit(limit)
        .lean();

      const jids = membros.map(m => m.idWhatsApp);

      // Resolve @lid → PN para buscar nomes no Usuario
      const lidMappings = await resolveIdentityMappings(jids);
      const lidParaPn = Object.fromEntries(lidMappings.map(({ lid, pn }) => [lid, pn]));
      const pnsResolvidos = Object.values(lidParaPn);

      const usuariosMap = {};
      if (jids.length) {
        const usuarios = await Usuario.find({ idWhatsApp: { $in: [...jids, ...pnsResolvidos] } })
          .select('idWhatsApp nome displayName username telefone')
          .lean();
        for (const u of usuarios) usuariosMap[u.idWhatsApp] = u;
      }

      const ranking = membros.map(m => {
        const pnResolvido = lidParaPn[m.idWhatsApp] || m.idWhatsApp;
        const u = usuariosMap[m.idWhatsApp] || usuariosMap[pnResolvido] || {};
        return {
          idWhatsApp: m.idWhatsApp,
          nome:       nomeExibicaoSeguro(u, m.idWhatsApp),
          telefone:   telefoneExibicaoSeguro(u, pnResolvido),
          gold:       m.gold ?? 0,
          xp:         m.xp   ?? 0,
          level:      m.level ?? 1,
        };
      });

      return res.json({ ranking });
    } catch (err) {
      console.error('[API] GET /admin/grupo/:jid/gold-ranking:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // DELETE /api/admin/grupo/:jid/gold/reset
  // Zera o gold de TODOS os membros de um grupo.
  // ─────────────────────────────────────────────────────────────────────────────
  router.delete('/admin/grupo/:jid/gold/reset', adminAuth, async (req, res) => {
    try {
      const jid = decodeURIComponent(req.params.jid);
      if (!jid || jid.length > 200) return res.status(400).json({ error: 'JID inválido.' });

      const resultado = await CarteiraGrupo.updateMany(
        { idGrupo: jid },
        { $set: { gold: 0 } }
      );

      if (!resultado.matchedCount)
        return res.status(404).json({ error: 'Nenhum membro encontrado nesse grupo.' });

      return res.json({ ok: true, membrosAtualizados: resultado.modifiedCount });
    } catch (err) {
      console.error('[API] DELETE /admin/grupo/:jid/gold/reset:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
