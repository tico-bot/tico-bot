'use strict';

module.exports = function registrarNotificacoes(router, {
  Usuario,
  Follow,
  Notification,
  CarteiraGrupo,
  ContratoTrabalho,
  nomeExibicaoSeguro,
  nomeGrupo,
  nomeGrupoFallback,
  resolverIdentidadesUsuario,
  auth,
  accountAuth,
  findSocialProfile,
  registrarNotificacao,
}) {
  // GET /api/user/follow-requests — pending requests received by the authenticated owner.
  router.get('/user/follow-requests', auth, accountAuth, async (req, res) => {
    try {
      const rows = await Follow.find({ followingId: req.user.idWhatsApp, status: 'pending' })
        .sort({ createdAt: -1 }).limit(100).lean();
      const ids = rows.map(row => row.followerId);
      const pessoas = ids.length
        ? await Usuario.find({ idWhatsApp: { $in: ids } }).select('idWhatsApp uid username displayName nome').lean()
        : [];
      const pessoasMap = new Map(pessoas.map(pessoa => [pessoa.idWhatsApp, pessoa]));
      const requests = ids.map(id => {
        const pessoa = pessoasMap.get(id);
        return (pessoa?.username || pessoa?.uid) ? {
          username: pessoa.username || null,
          profileId: pessoa.uid || null,
          name: nomeExibicaoSeguro(pessoa, pessoa.idWhatsApp),
        } : null;
      }).filter(Boolean);
      return res.json({ requests });
    } catch (err) {
      console.error('[API] GET /user/follow-requests:', err);
      return res.status(500).json({ error: 'Não foi possível carregar as solicitações.' });
    }
  });

  // PATCH /api/user/follow-requests/:username — accept or reject a pending request.
  router.patch('/user/follow-requests/:username', auth, accountAuth, async (req, res) => {
    const action = String(req.body?.action || '').toLowerCase();
    if (!['accept', 'reject'].includes(action)) {
      return res.status(400).json({ error: 'Ação inválida.' });
    }
    try {
      const pessoa = await findSocialProfile(req.params.username, 'idWhatsApp uid');
      if (!pessoa) return res.status(404).json({ error: 'Solicitação não encontrada.' });
      const filtro = {
        followerId: pessoa.idWhatsApp,
        followingId: req.user.idWhatsApp,
        status: 'pending',
      };
      if (action === 'accept') {
        const atualizado = await Follow.findOneAndUpdate(
          filtro, { $set: { status: 'accepted' } }, { returnDocument: 'after' },
        ).lean();
        if (!atualizado) return res.status(404).json({ error: 'Solicitação não encontrada.' });
        await registrarNotificacao(req.user.idWhatsApp, pessoa.idWhatsApp, 'new_follower');
        await registrarNotificacao(pessoa.idWhatsApp, req.user.idWhatsApp, 'follow_accepted');
      } else {
        const removido = await Follow.deleteOne(filtro);
        if (!removido.deletedCount) return res.status(404).json({ error: 'Solicitação não encontrada.' });
        await registrarNotificacao(pessoa.idWhatsApp, req.user.idWhatsApp, 'follow_rejected');
      }
      return res.json({ status: action === 'accept' ? 'accepted' : 'rejected' });
    } catch (err) {
      console.error('[API] PATCH /user/follow-requests/:username:', err);
      return res.status(500).json({ error: 'Não foi possível atualizar a solicitação.' });
    }
  });

  // GET /api/user/notifications â€” private notification inbox for the signed-in account.
  router.get('/user/notifications', auth, accountAuth, async (req, res) => {
    try {
      const recipientId = req.user.idWhatsApp;
      const [rows, unreadCount] = await Promise.all([
        Notification.find({ recipientId }).sort({ createdAt: -1 }).limit(60).lean(),
        Notification.countDocuments({ recipientId, readAt: null }),
      ]);
      const actorIds = [...new Set(rows.map(row => row.actorId).filter(Boolean))];
      const actors = actorIds.length
        ? await Usuario.find({ idWhatsApp: { $in: actorIds } })
          .select('idWhatsApp uid username displayName nome').lean()
        : [];
      const actorsById = new Map(actors.map(actor => [actor.idWhatsApp, actor]));
      const definitions = {
        support_update: { title: 'Atualização de chamado', message: () => 'Consulte a resposta na central de suporte.', action: 'none' },
        follow_request: {
          title: 'Novo pedido para seguir voc\u00ea',
          message: name => name + ' quer acompanhar seu perfil.',
          action: 'requests',
        },
        new_follower: {
          title: 'Novo seguidor',
          message: name => name + ' come\u00e7ou a seguir voc\u00ea.',
          action: 'profile',
        },
        follow_accepted: {
          title: 'Pedido aceito',
          message: name => name + ' aceitou sua solicita\u00e7\u00e3o. Agora voc\u00ea pode acompanhar o perfil.',
          action: 'profile',
        },
        follow_rejected: {
          title: 'Solicita\u00e7\u00e3o n\u00e3o aprovada',
          message: name => name + ' n\u00e3o aprovou sua solicita\u00e7\u00e3o para seguir o perfil.',
          action: 'profile',
        },
        ppp_match: {
          title: 'Novo Match no PPP',
          message: name => name + ' correspondeu ao seu interesse. VocÃªs tÃªm um novo Match na rede PPP.',
          action: 'profile',
        },
        note_reply: {
          title: 'Nova resposta à sua Nota',
          message: name => name + ' respondeu à sua Nota.',
          action: 'notes',
        },
        note_mention: {
          title: 'Você foi marcado em uma Nota',
          message: name => name + ' marcou você em uma Nota.',
          action: 'note_mention',
        },
        ppp_interest: {
          title: 'Novo interesse no PPP',
          message: () => 'AlguÃ©m demonstrou interesse no seu perfil. A identidade sÃ³ Ã© revelada quando o interesse Ã© recÃ­proco e vira Match.',
          action: 'none',
        },    };
      const notifications = rows.map(row => {
        const actor = actorsById.get(row.actorId);
        const definition = definitions[row.type] || {
          title: 'Atualiza\u00e7\u00e3o social',
          message: name => 'Voc\u00ea recebeu uma atualiza\u00e7\u00e3o de ' + name + '.',
          action: 'profile',
        };
        const actorName = actor ? nomeExibicaoSeguro(actor, actor.idWhatsApp) : 'Algu\u00e9m';
        return {
          id: String(row._id || row.id || ''),
          type: row.type,
          title: definition.title,
          message: definition.message(actorName),
          action: definition.action,
          resourceId: row.resourceId || null,
          actor: actor ? {
            name: actorName,
            username: actor.username || null,
            profileId: actor.uid || null,
          } : null,
          read: Boolean(row.readAt),
          createdAt: row.createdAt || null,
        };
      });
      return res.json({ notifications, unreadCount });
    } catch (err) {
      console.error('[API] GET /user/notifications:', err);
      return res.status(500).json({ error: 'Nao foi possivel carregar suas notificacoes.' });
    }
  });

  // PATCH /api/user/notifications/read â€” mark all notifications as read.
  router.patch('/user/notifications/read', auth, accountAuth, async (req, res) => {
    try {
      const result = await Notification.updateMany(
        { recipientId: req.user.idWhatsApp, readAt: null },
        { $set: { readAt: new Date() } },
      );
      return res.json({ updated: Number(result.modifiedCount || 0), unreadCount: 0 });
    } catch (err) {
      console.error('[API] PATCH /user/notifications/read:', err);
      return res.status(500).json({ error: 'Nao foi possivel atualizar suas notificacoes.' });
    }
  });
  // GET /api/user/grupos
  router.get('/user/grupos', auth, async (req, res) => {
    try {
      const idWhatsApp = req.user.idWhatsApp;
      let carteiras = await CarteiraGrupo
        .find({ idWhatsApp })
        .sort({ xp: -1 })
        .lean();

      if (!carteiras.length) {
        const identidades = await resolverIdentidadesUsuario(idWhatsApp);
        const outrasIdentidades = identidades.filter(id => id !== idWhatsApp);
        if (outrasIdentidades.length) {
          carteiras = await CarteiraGrupo
            .find({ idWhatsApp: { $in: outrasIdentidades } })
            .sort({ xp: -1 })
            .lean();
        }
      }

      // Filtra apenas carteiras de grupos válidos (@g.us)
      carteiras = carteiras.filter(c => c.idGrupo && typeof c.idGrupo === 'string' && c.idGrupo.endsWith('@g.us'));

      // Busca nomes reais dos grupos a partir de qualquer carteira que tenha o campo
      const jidsGruposUser = carteiras.map(c => c.idGrupo);
      const nomesGruposMap = {};
      if (jidsGruposUser.length) {
        const docsNomes = await CarteiraGrupo.aggregate([
          { $match: { idGrupo: { $in: jidsGruposUser } } },
          { $group: {
            _id:        '$idGrupo',
            nomeCustom: { $max: '$nomeCustom' },
            nomeGrupo:  { $max: '$nomeGrupo' },
          }},
        ]);
        for (const d of docsNomes) nomesGruposMap[d._id] = nomeGrupo(d, d._id);
      }

      const contratosClt = jidsGruposUser.length
        ? await ContratoTrabalho.find({
          idGrupo: { $in: jidsGruposUser },
          funcionarioAliases: { $in: (await resolverIdentidadesUsuario(idWhatsApp)) },
          status: 'ativo',
        }).select('idGrupo cargo empresaNome').lean()
        : [];
      const empregoCltPorGrupo = new Map(contratosClt.map(contrato => [
        contrato.idGrupo,
        contrato.cargo + ' — ' + contrato.empresaNome,
      ]));

      const grupos = carteiras.map(c => ({
        jid:          c.idGrupo,
        nome:         nomesGruposMap[c.idGrupo] || nomeGrupoFallback(c.idGrupo),
        xp:           c.xp           ?? 0,
        level:        c.level        ?? 1,
        gold:         c.gold         ?? 0,
        mensagens:    c.mensagens    ?? 0,
        empregoAtual: empregoCltPorGrupo.get(c.idGrupo) || c.empregoAtual || null,
        varaEquipada: c.varaEquipada ?? null,
        statsPesca:   c.statsPesca   ?? null,
      }));

      return res.json({ grupos });
    } catch (err) {
      console.error('[API] GET /user/grupos:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
