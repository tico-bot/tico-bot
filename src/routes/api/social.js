'use strict';

module.exports = function registrarSocial(router, {
  Usuario,
  Follow,
  UserBlock,
  SocialReport,
  nomeExibicaoSeguro,
  auth,
  optionalAuth,
  accountAuth,
  findSocialProfile,
  deduplicarPerfisSocial,
  registrarNotificacao,
}) {
  // GET /api/user/search — searches only accounts with a public profile identifier.
  router.get('/user/search', optionalAuth, async (req, res) => {
    try {
      const rawQuery = String(req.query.q || '').normalize('NFC').trim().replace(/^@/, '').slice(0, 48);
      if (rawQuery.length < 2) return res.json({ profiles: [], total: 0 });

      const expression = new RegExp(rawQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const matches = await Usuario.find({
        $or: [
          { username: expression },
          { displayName: expression },
          { nome: expression },
        ],
      })
        .select('idWhatsApp uid username displayName nome bio profilePrivate')
        .limit(80)
        .lean();

      const perfisUnicos = await deduplicarPerfisSocial(
        matches.filter(user => user?.username || user?.uid)
      );
      const profiles = perfisUnicos.slice(0, 20).map(user => ({
        username: user.username || null,
        profileId: user.uid || null,
        name: nomeExibicaoSeguro(user, user.idWhatsApp),
        profilePrivate: user.profilePrivate === true,
      }));

      return res.json({ profiles, total: profiles.length });
    } catch (err) {
      console.error('[API] GET /user/search:', err);
      return res.status(500).json({ error: 'Não foi possível pesquisar perfis.' });
    }
  });

  // GET /api/user/profile/:username — profile social with server-side privacy enforcement.
  router.get('/user/profile/:username', optionalAuth, async (req, res) => {
    try {
      const username = String(req.params.username || '').trim().toLowerCase();
      if (!/^(?:[a-z0-9_]{3,30}|[a-f0-9]{24})$/i.test(username)) {
        return res.status(400).json({ error: 'Nome de usuário inválido.' });
      }
      const usuario = await findSocialProfile(username, 'idWhatsApp uid username displayName nome bio profilePrivate xp level mensagens');
      if (!usuario) return res.status(404).json({ error: 'Perfil não encontrado.' });

      const viewerId = req.viewer?.idWhatsApp || null;
      const isOwner = viewerId === usuario.idWhatsApp;
      const [blockByViewer, blockByProfile] = viewerId && !isOwner
        ? await Promise.all([
          UserBlock.findOne({ blockerId: viewerId, blockedId: usuario.idWhatsApp }).select('_id').lean(),
          UserBlock.findOne({ blockerId: usuario.idWhatsApp, blockedId: viewerId }).select('_id').lean(),
        ])
        : [null, null];
      const blockStatus = blockByViewer ? 'blocked_by_you' : blockByProfile ? 'blocked_you' : 'none';
      const [followersCount, followingCount, relacao] = await Promise.all([
        Follow.countDocuments({ followingId: usuario.idWhatsApp, status: 'accepted' }),
        Follow.countDocuments({ followerId: usuario.idWhatsApp, status: 'accepted' }),
        viewerId && !isOwner
          ? Follow.findOne({ followerId: viewerId, followingId: usuario.idWhatsApp }).select('status').lean()
          : null,
      ]);
      const profilePrivate = usuario.profilePrivate === true;
      const isFollowing = isOwner || relacao?.status === 'accepted';
      const locked = blockStatus !== 'none' || (profilePrivate && !isFollowing);
      return res.json({
        profile: {
          username: usuario.username || null,
          profileId: usuario.uid || null,
          name: nomeExibicaoSeguro(usuario, usuario.idWhatsApp),
          bio: usuario.bio || null,
          profilePrivate,
          locked,
          cosmeticTitle:locked?null:await require('../../services/tico-achievement-service').achievements.publicTitle(usuario.idWhatsApp),
          isOwner,
          followStatus: isOwner ? 'self' : (blockStatus !== 'none' ? 'none' : (relacao?.status || 'none')),
          blockStatus,
          followersCount,
          followingCount,
          stats: locked ? null : {
            level: Math.max(1, Number(usuario.level) || 1),
            xp: Math.max(0, Number(usuario.xp) || 0),
            messages: Math.max(0, Number(usuario.mensagens) || 0),
          },
        },
      });
    } catch (err) {
      console.error('[API] GET /user/profile/:username:', err);
      return res.status(500).json({ error: 'Não foi possível carregar este perfil.' });
    }
  });

  // GET /api/user/profile/:username/connections — only public names, never phone numbers.
  router.get('/user/profile/:username/connections', optionalAuth, async (req, res) => {
    try {
      const username = String(req.params.username || '').trim().toLowerCase();
      const type = String(req.query.type || '').toLowerCase();
      if (!['followers', 'following'].includes(type)) {
        return res.status(400).json({ error: 'Tipo de conexão inválido.' });
      }
      const usuario = await findSocialProfile(username, 'idWhatsApp uid username profilePrivate');
      if (!usuario) return res.status(404).json({ error: 'Perfil não encontrado.' });
      const viewerId = req.viewer?.idWhatsApp || null;
      const isOwner = viewerId === usuario.idWhatsApp;
      if (usuario.profilePrivate === true && !isOwner) {
        const accepted = viewerId && await Follow.findOne({
          followerId: viewerId, followingId: usuario.idWhatsApp, status: 'accepted',
        }).select('_id').lean();
        if (!accepted) return res.status(403).json({ error: 'A lista fica disponível apenas para seguidores aprovados.' });
      }
      if (viewerId && !isOwner) {
        const [blockByViewer, blockByProfile] = await Promise.all([
          UserBlock.findOne({ blockerId: viewerId, blockedId: usuario.idWhatsApp }).select('_id').lean(),
          UserBlock.findOne({ blockerId: usuario.idWhatsApp, blockedId: viewerId }).select('_id').lean(),
        ]);
        if (blockByViewer || blockByProfile) {
          return res.status(403).json({ error: 'As conexões deste perfil não estão disponíveis.' });
        }
      }
      const filtro = type === 'followers'
        ? { followingId: usuario.idWhatsApp, status: 'accepted' }
        : { followerId: usuario.idWhatsApp, status: 'accepted' };
      const rows = await Follow.find(filtro).sort({ createdAt: -1 }).limit(100).lean();
      const ids = rows.map(row => type === 'followers' ? row.followerId : row.followingId);
      const pessoas = ids.length
        ? await Usuario.find({ idWhatsApp: { $in: ids } }).select('idWhatsApp uid username displayName nome').lean()
        : [];
      const pessoasMap = new Map(pessoas.map(pessoa => [pessoa.idWhatsApp, pessoa]));
      const connections = ids.map(id => {
        const pessoa = pessoasMap.get(id);
        return (pessoa?.username || pessoa?.uid) ? {
          username: pessoa.username || null,
          profileId: pessoa.uid || null,
          name: nomeExibicaoSeguro(pessoa, pessoa.idWhatsApp),
        } : null;
      }).filter(Boolean);
      return res.json({ connections, total: connections.length });
    } catch (err) {
      console.error('[API] GET /user/profile/:username/connections:', err);
      return res.status(500).json({ error: 'Não foi possível carregar as conexões.' });
    }
  });

  // GET /api/user/social/me — own social counters and privacy.
  router.get('/user/social/me', auth, accountAuth, async (req, res) => {
    try {
      const idWhatsApp = req.user.idWhatsApp;
      const usuario = await Usuario.findOne({ idWhatsApp }).select('profilePrivate').lean();
      if (!usuario) return res.status(404).json({ error: 'Usuário não encontrado.' });
      const [followersCount, followingCount, pendingCount] = await Promise.all([
        Follow.countDocuments({ followingId: idWhatsApp, status: 'accepted' }),
        Follow.countDocuments({ followerId: idWhatsApp, status: 'accepted' }),
        Follow.countDocuments({ followingId: idWhatsApp, status: 'pending' }),
      ]);
      return res.json({
        profilePrivate: usuario.profilePrivate === true,
        followersCount, followingCount, pendingCount,
      });
    } catch (err) {
      console.error('[API] GET /user/social/me:', err);
      return res.status(500).json({ error: 'Não foi possível carregar suas informações sociais.' });
    }
  });

  // GET /api/user/social/me/connections — connection lists for the authenticated owner.
  router.get('/user/social/me/connections', auth, accountAuth, async (req, res) => {
    try {
      const type = String(req.query.type || '').toLowerCase();
      if (!['followers', 'following'].includes(type)) {
        return res.status(400).json({ error: 'Tipo de conexão inválido.' });
      }
      const idWhatsApp = req.user.idWhatsApp;
      const filtro = type === 'followers'
        ? { followingId: idWhatsApp, status: 'accepted' }
        : { followerId: idWhatsApp, status: 'accepted' };
      const rows = await Follow.find(filtro).sort({ createdAt: -1 }).limit(100).lean();
      const ids = rows.map(row => type === 'followers' ? row.followerId : row.followingId);
      const pessoas = ids.length
        ? await Usuario.find({ idWhatsApp: { $in: ids } }).select('idWhatsApp uid username displayName nome').lean()
        : [];
      const pessoasMap = new Map(pessoas.map(pessoa => [pessoa.idWhatsApp, pessoa]));
      const connections = ids.map(id => {
        const pessoa = pessoasMap.get(id);
        return (pessoa?.username || pessoa?.uid) ? {
          username: pessoa.username || null,
          profileId: pessoa.uid || null,
          name: nomeExibicaoSeguro(pessoa, pessoa.idWhatsApp),
        } : null;
      }).filter(Boolean);
      return res.json({ connections, total: connections.length });
    } catch (err) {
      console.error('[API] GET /user/social/me/connections:', err);
      return res.status(500).json({ error: 'Não foi possível carregar suas conexões.' });
    }
  });

  // PATCH /api/user/profile-privacy — switch between public and private.
  router.patch('/user/profile-privacy', auth, accountAuth, async (req, res) => {
    if (typeof req.body?.profilePrivate !== 'boolean') {
      return res.status(400).json({ error: 'profilePrivate deve ser true ou false.' });
    }
    try {
      const atualizado = await Usuario.findOneAndUpdate(
        { idWhatsApp: req.user.idWhatsApp },
        { $set: { profilePrivate: req.body.profilePrivate } },
        { returnDocument: 'after', runValidators: true },
      ).select('profilePrivate').lean();
      if (!atualizado) return res.status(404).json({ error: 'Usuário não encontrado.' });
      return res.json({ profilePrivate: atualizado.profilePrivate === true });
    } catch (err) {
      console.error('[API] PATCH /user/profile-privacy:', err);
      return res.status(500).json({ error: 'Não foi possível salvar a privacidade do perfil.' });
    }
  });

  // POST /api/user/follow/:username — follow public accounts or request private access.
  router.post('/user/follow/:username', auth, accountAuth, async (req, res) => {
    try {
      const username = String(req.params.username || '').trim().toLowerCase();
      const target = await findSocialProfile(username, 'idWhatsApp uid profilePrivate username');
      if (!target) return res.status(404).json({ error: 'Perfil não encontrado.' });
      if (target.idWhatsApp === req.user.idWhatsApp) {
        return res.status(400).json({ error: 'Você não pode seguir sua própria conta.' });
      }
      const [blockByViewer, blockByTarget] = await Promise.all([
        UserBlock.findOne({ blockerId: req.user.idWhatsApp, blockedId: target.idWhatsApp }).select('_id').lean(),
        UserBlock.findOne({ blockerId: target.idWhatsApp, blockedId: req.user.idWhatsApp }).select('_id').lean(),
      ]);
      if (blockByViewer || blockByTarget) {
        return res.status(403).json({ error: 'Não é possível seguir este perfil.' });
      }
      const filtro = { followerId: req.user.idWhatsApp, followingId: target.idWhatsApp };
      const existing = await Follow.findOne(filtro).select('status').lean();
      if (existing?.status === 'accepted') return res.json({ status: 'following' });
      const previousStatus = existing?.status || null;
      const status = target.profilePrivate === true ? 'pending' : 'accepted';
      try {
        await Follow.findOneAndUpdate(
          filtro,
          { $set: { status }, $setOnInsert: filtro },
          { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
        );
      } catch (error) {
        if (error?.code !== 11000) throw error;
        const current = await Follow.findOne(filtro).select('status').lean();
        if (current?.status !== 'accepted' && status === 'accepted') {
          await Follow.updateOne(filtro, { $set: { status: 'accepted' } });
        }
      }
      if (previousStatus !== status) {
        await registrarNotificacao(target.idWhatsApp, req.user.idWhatsApp, status === 'pending' ? 'follow_request' : 'new_follower');
      }
      return res.json({ status: status === 'pending' ? 'pending' : 'following' });
    } catch (err) {
      console.error('[API] POST /user/follow/:username:', err);
      return res.status(500).json({ error: 'Não foi possível concluir esta ação.' });
    }
  });

  // DELETE /api/user/follow/:username — unfollow or cancel a pending request.
  router.delete('/user/follow/:username', auth, accountAuth, async (req, res) => {
    try {
      const target = await findSocialProfile(req.params.username, 'idWhatsApp uid');
      if (!target) return res.status(404).json({ error: 'Perfil não encontrado.' });
      await Follow.deleteOne({ followerId: req.user.idWhatsApp, followingId: target.idWhatsApp });
      return res.json({ status: 'none' });
    } catch (err) {
      console.error('[API] DELETE /user/follow/:username:', err);
      return res.status(500).json({ error: 'Não foi possível remover esta conexão.' });
    }
  });

  // POST /api/user/block/:username — block an account and remove the follow relationship in both directions.
  router.post('/user/block/:username', auth, accountAuth, async (req, res) => {
    try {
      const target = await findSocialProfile(req.params.username, 'idWhatsApp uid');
      if (!target) return res.status(404).json({ error: 'Perfil não encontrado.' });
      const blockerId = req.user.idWhatsApp;
      if (target.idWhatsApp === blockerId) {
        return res.status(400).json({ error: 'Você não pode bloquear sua própria conta.' });
      }
      const filter = { blockerId, blockedId: target.idWhatsApp };
      await UserBlock.findOneAndUpdate(
        filter,
        { $setOnInsert: filter },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      );
      await Promise.all([
        Follow.deleteOne({ followerId: blockerId, followingId: target.idWhatsApp }),
        Follow.deleteOne({ followerId: target.idWhatsApp, followingId: blockerId }),
      ]);
      return res.json({ status: 'blocked' });
    } catch (err) {
      console.error('[API] POST /user/block/:username:', err);
      return res.status(500).json({ error: 'Não foi possível bloquear este perfil.' });
    }
  });

  // DELETE /api/user/block/:username — remove a block created by the authenticated account.
  router.delete('/user/block/:username', auth, accountAuth, async (req, res) => {
    try {
      const target = await findSocialProfile(req.params.username, 'idWhatsApp uid');
      if (!target) return res.status(404).json({ error: 'Perfil não encontrado.' });
      const result = await UserBlock.deleteOne({
        blockerId: req.user.idWhatsApp,
        blockedId: target.idWhatsApp,
      });
      return res.json({ status: result.deletedCount ? 'unblocked' : 'none' });
    } catch (err) {
      console.error('[API] DELETE /user/block/:username:', err);
      return res.status(500).json({ error: 'Não foi possível desbloquear este perfil.' });
    }
  });

  // POST /api/user/report/:username — persist a moderation report without revealing reporter identity.
  router.post('/user/report/:username', auth, accountAuth, async (req, res) => {
    try {
      const target = await findSocialProfile(req.params.username, 'idWhatsApp uid');
      if (!target) return res.status(404).json({ error: 'Perfil não encontrado.' });
      if (target.idWhatsApp === req.user.idWhatsApp) {
        return res.status(400).json({ error: 'Você não pode denunciar sua própria conta.' });
      }
      const reason = String(req.body?.reason || '').trim().toLowerCase();
      const allowedReasons = ['spam', 'harassment', 'impersonation', 'inappropriate', 'scam', 'other'];
      if (!allowedReasons.includes(reason)) {
        return res.status(400).json({ error: 'Selecione um motivo válido para a denúncia.' });
      }
      const details = typeof req.body?.details === 'string' ? req.body.details.trim() : '';
      if (details.length > 1000) {
        return res.status(400).json({ error: 'A descrição deve ter no máximo 1000 caracteres.' });
      }
      await SocialReport.create({
        reporterId: req.user.idWhatsApp,
        reportedId: target.idWhatsApp,
        reason,
        details,
        status: 'pending',
      });
      return res.status(201).json({ status: 'received' });
    } catch (err) {
      console.error('[API] POST /user/report/:username:', err);
      return res.status(500).json({ error: 'Não foi possível enviar a denúncia.' });
    }
  });
};
