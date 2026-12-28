'use strict';

module.exports = function registrarRanking(router, {
  Usuario,
  CarteiraGrupo,
  resolveIdentityMappings,
  validarNomeExibicao,
  dadosPublicosUsuario,
  calcularLevel,
  nomeGrupo,
}) {
  // GET /api/grupos
  router.get('/grupos', async (req, res) => {
    try {
      const grupos = await CarteiraGrupo.aggregate([
        { $match: { idGrupo: { $regex: /@g\.us$/ } } },
        {
          $group: {
            _id:        '$idGrupo',
            membros:    { $sum: 1 },
            xpTotal:    { $sum: '$xp' },
            nomeCustom: { $max: '$nomeCustom' },
            nomeGrupo:  { $max: '$nomeGrupo' },
            mensagens:  { $first: '$mensagens' },
          },
        },
        { $sort: { xpTotal: -1 } },
      ]);

      const GrupoConfig = require('../../models/GrupoConfig');
      const jids    = grupos.map(g => g._id);
      const configs = await GrupoConfig.find({ idGrupo: { $in: jids } }).lean();
      const configMap = Object.fromEntries(configs.map(c => [c.idGrupo, c]));

      const resultado = grupos.map(g => {
        const cfg = configMap[g._id] || {};
        const docCombined = {
          nomeCustom: cfg.nomeCustom || g.nomeCustom,
          nomeGrupo:  cfg.nomeGrupo  || g.nomeGrupo,
        };
        return {
          jid:        g._id,
          idGrupo:    g._id,
          nome:       nomeGrupo(docCombined, g._id),
          nomeCustom: docCombined.nomeCustom || null,
          membros:    g.membros,
          xpTotal:    g.xpTotal,
          mensagens:  g.mensagens || {},
          config: {
            botAtivo:    cfg.botAtivo    ?? true,
            antiLink:    cfg.antiLink    ?? false,
            boasVindas:  cfg.boasVindas  ?? true,
            xpAtivo:     cfg.xpAtivo     ?? false,
            antiLinkGp: cfg.antiLinkGp ?? cfg.antiLink ?? false,
            antiPalavraAtivo: cfg.antiPalavraAtivo ?? false,
            antiVideoAtivo: cfg.antiVideoAtivo ?? false,
            antiImgAtivo: cfg.antiImgAtivo ?? false,
            antiAudioAtivo: cfg.antiAudioAtivo ?? false,
            antiDocAtivo: cfg.antiDocAtivo ?? false,
            antiContatoAtivo: cfg.antiContatoAtivo ?? false,
            antiStickerAtivo: cfg.antiStickerAtivo ?? false,
            antiLocAtivo: cfg.antiLocAtivo ?? false,
            antiCatalogoAtivo: cfg.antiCatalogoAtivo ?? false,
            antiStatusGrupoAtivo: cfg.antiStatusGrupoAtivo ?? false,
            slowModeAtivo: cfg.slowModeAtivo ?? false,
            antiFloodAtivo: cfg.antiFloodAtivo ?? false,
            planoAcessoManual: cfg.planoAcessoManual === 'vip' ? 'vip' : 'automatico',
            modoInterface: 'interativo',
          },
        };
      });

      return res.json({ grupos: resultado });
    } catch (err) {
      console.error('[API] GET /grupos:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/user/ranking/grupo?jid=xxx
  // Ranking de um grupo específico (xp/gold/mensagens daquele grupo).
  //
  // Query params: jid (obrigatório), limit (padrão 100, máx 200)
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/user/ranking/grupo', async (req, res) => {
    try {
      const jid = decodeURIComponent(req.query.jid || '');
      if (!jid) return res.status(400).json({ error: 'jid é obrigatório.' });

      const limit = Math.min(parseInt(req.query.limit, 10) || 100, 200);

      const membros = await CarteiraGrupo
        .find({ idGrupo: jid })
        .sort({ xp: -1 })
        .lean();

      const jidsUsuarios = membros.map(m => m.idWhatsApp);
      const lidMaps = await resolveIdentityMappings(jidsUsuarios);
      const lidParaPn = Object.fromEntries(lidMaps.map(({ lid, pn }) => [lid, pn]));
      const pnParaLid = Object.fromEntries(lidMaps.map(({ pn, lid }) => [pn, lid]));

      const todosJidsBusca = [...new Set([...jidsUsuarios, ...Object.values(lidParaPn), ...Object.values(pnParaLid)])];
      const usuarios = todosJidsBusca.length
        ? await Usuario.find({ idWhatsApp: { $in: todosJidsBusca } }).select('idWhatsApp nome displayName username telefone bio mostrarTelefonePublico').lean()
        : [];
      const usuariosMap = Object.fromEntries(usuarios.map(u => [u.idWhatsApp, u]));

      const mapaDeduplicado = new Map();
      for (const m of membros) {
        const pn = m.idWhatsApp?.endsWith('@lid')
          ? lidParaPn[m.idWhatsApp]
          : (m.idWhatsApp?.endsWith('@s.whatsapp.net') ? m.idWhatsApp : null);
        const lid = m.idWhatsApp?.endsWith('@lid') ? m.idWhatsApp : (pn ? pnParaLid[pn] : null);
        const chave = pn || m.idWhatsApp;

        const candidatos = [usuariosMap[m.idWhatsApp], pn ? usuariosMap[pn] : null, lid ? usuariosMap[lid] : null].filter(Boolean);
        const u = candidatos.find(usuario => usuario.displayName)
          || candidatos.find(usuario => usuario.nome)
          || candidatos.find(usuario => usuario.username)
          || candidatos[0] || {};
        const publico = dadosPublicosUsuario(candidatos, pn || m.idWhatsApp);
        const nomeFinal = publico.nome || validarNomeExibicao(m.nome, [m.idWhatsApp]) || 'Anônimo';

        if (!mapaDeduplicado.has(chave)) {
          mapaDeduplicado.set(chave, {
            nome:       nomeFinal,
            telefone:   publico.telefone,
            telefoneOculto: publico.telefoneOculto,
            bio:        publico.bio,
            xp:         m.xp        ?? 0,
            gold:       m.gold      ?? 0,
            mensagens:  m.mensagens ?? 0,
          });
        } else {
          const item = mapaDeduplicado.get(chave);
          item.xp        += (m.xp ?? 0);
          item.gold      += (m.gold ?? 0);
          item.mensagens += (m.mensagens ?? 0);
          if (nomeFinal !== 'Anônimo' && item.nome === 'Anônimo') item.nome = nomeFinal;
          item.telefoneOculto = item.telefoneOculto || publico.telefoneOculto;
          if (item.telefoneOculto) {
            item.telefone = null;
          } else if (!item.telefone && publico.telefone) {
            item.telefone = publico.telefone;
          }
          if (!item.bio && publico.bio) item.bio = publico.bio;
        }
      }

      const rankingSemOrdem = Array.from(mapaDeduplicado.values());
      rankingSemOrdem.sort((a, b) => b.xp - a.xp);

      const ranking = rankingSemOrdem.slice(0, limit).map((r, i) => ({
        ...r,
        level:   calcularLevel(r.xp),
        posicao: i + 1,
      }));

      return res.json({ ranking, total: rankingSemOrdem.length });
    } catch (err) {
      console.error('[API] GET /user/ranking/grupo:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
