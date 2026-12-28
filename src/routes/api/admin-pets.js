'use strict';

module.exports = function registrarAdminPets(router, { Usuario, CarteiraGrupo, resolveDisplayName, nomeGrupo, nomeGrupoFallback, adminAuth }) {
  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/admin/pets
  // Lista todos os pets ativos no banco.
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/admin/pets', adminAuth, async (req, res) => {
    try {
      const carteirasComPet = await CarteiraGrupo.find({
        'pet.name': { $exists: true, $nin: [null, ''] },
      }).select('idWhatsApp idGrupo pet nomeCustom nome').lean();

      if (!carteirasComPet.length) return res.json({ pets: [] });

      const jids = [...new Set(carteirasComPet.map(c => c.idWhatsApp))];
      const usuarios = await Usuario.find({ idWhatsApp: { $in: jids } })
        .select('idWhatsApp nome displayName username telefone')
        .lean();
      const usuariosMap = Object.fromEntries(usuarios.map(u => [u.idWhatsApp, u]));

      const jidsGrupos = [...new Set(carteirasComPet.map(c => c.idGrupo))];
      const nomesGrupos = await CarteiraGrupo.aggregate([
        { $match: { idGrupo: { $in: jidsGrupos } } },
        { $group: { _id: '$idGrupo', nomeCustom: { $max: '$nomeCustom' }, nomeGrupo: { $max: '$nomeGrupo' } } },
      ]);
      const nomesGruposMap = Object.fromEntries(
        nomesGrupos.map(g => [g._id, nomeGrupo(g, g._id)])
      );

      const pets = await Promise.all(carteirasComPet.map(async c => {
        const u = usuariosMap[c.idWhatsApp] || {};
        const nomeDono = await resolveDisplayName(c.idWhatsApp, null, {}, {
          preferredName: u.displayName || u.nome || u.username,
          fallback: 'Usuário',
        });
        return {
          idDono: c.idWhatsApp,
          nomeDono,
          nome:      c.pet.name,
          tipo:      c.pet.type    || '?',
          rarity:    c.pet.rarity  || '?',
          hp:        c.pet.health  ?? 100,
          maxHp:     100,
          energia:   c.pet.energy  ?? 0,
          fome:      c.pet.fullness ?? 0,
          higiene:   c.pet.hygiene ?? 100,
          nivel:     c.pet.level   ?? 1,
          xp:        c.pet.xp      ?? 0,
          happiness: c.pet.happiness ?? 0,
          estagio:   c.pet.level >= 50 ? 'Lendário' : c.pet.level >= 25 ? 'Adulto' : c.pet.level >= 10 ? 'Jovem' : 'Filhote',
          acessorios: c.pet.accessories ?? [],
          idGrupo:   c.idGrupo,
          nomeGrupo: nomesGruposMap[c.idGrupo] || nomeGrupoFallback(c.idGrupo),
        };
      }));

      return res.json({ pets });
    } catch (err) {
      console.error('[API] GET /admin/pets:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // POST /api/admin/pets/curar
  // Restaura HP do pet ao máximo.
  // Body: { idDono, idGrupo? }
  // ─────────────────────────────────────────────────────────────────────────────
  router.post('/admin/pets/curar', adminAuth, async (req, res) => {
    try {
      const { idDono, idGrupo } = req.body || {};
      if (!idDono)  return res.status(400).json({ error: 'idDono é obrigatório.' });
      if (!idGrupo) return res.status(400).json({ error: 'idGrupo é obrigatório.' });

      const carteira = await CarteiraGrupo.findOne({ idWhatsApp: idDono, idGrupo });
      if (!carteira?.pet?.name) return res.status(404).json({ error: 'Pet não encontrado.' });

      carteira.pet.health    = 100;
      carteira.pet.energy    = 100;
      carteira.pet.happiness = Math.min(100, (carteira.pet.happiness ?? 0) + 20);
      await carteira.save();

      return res.json({ ok: true, health: carteira.pet.health, energy: carteira.pet.energy });
    } catch (err) {
      console.error('[API] POST /admin/pets/curar:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // POST /api/admin/pets/alimentar
  // Zera a fome do pet.
  // Body: { idDono, idGrupo? }
  // ─────────────────────────────────────────────────────────────────────────────
  router.post('/admin/pets/alimentar', adminAuth, async (req, res) => {
    try {
      const { idDono, idGrupo } = req.body || {};
      if (!idDono)  return res.status(400).json({ error: 'idDono é obrigatório.' });
      if (!idGrupo) return res.status(400).json({ error: 'idGrupo é obrigatório.' });

      const carteira = await CarteiraGrupo.findOne({ idWhatsApp: idDono, idGrupo });
      if (!carteira?.pet?.name) return res.status(404).json({ error: 'Pet não encontrado.' });

      carteira.pet.fullness  = 100;
      carteira.pet.happiness = Math.min(100, (carteira.pet.happiness ?? 0) + 10);
      await carteira.save();

      return res.json({ ok: true, fullness: carteira.pet.fullness });
    } catch (err) {
      console.error('[API] POST /admin/pets/alimentar:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
