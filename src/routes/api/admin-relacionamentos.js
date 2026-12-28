'use strict';

module.exports = function registrarAdminRelacionamentos(router, {
  Usuario,
  CarteiraGrupo,
  normalizarJid,
  extrairNumero,
  resolveIdentityMappings,
  resolveDisplayName,
  nomeGrupo,
  nomeGrupoFallback,
  adminAuth,
}) {
  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/admin/relacionamentos
  // Lista todos os relacionamentos ativos (casadoCom no Usuario).
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/admin/relacionamentos', adminAuth, async (req, res) => {
    try {
      const comRelacionamento = await Usuario.find({
        casadoCom: { $exists: true, $ne: null, $ne: '' }
      }).select('idWhatsApp nome telefone casadoCom casadoTipo casadoDesde casadoNamoroDesde casadoCasamentoDesde casadoGrupo').lean();

      // Resolve os pares PN/LID pela camada central de identidade.
      const idsRelacionamento = comRelacionamento.map(u => u.idWhatsApp);
      const lidMaps = await resolveIdentityMappings(idsRelacionamento);
      const lidParaPn = Object.fromEntries(lidMaps.map(({ lid, pn }) => [lid, pn]));
      const pnParaLid = Object.fromEntries(lidMaps.map(({ pn, lid }) => [pn, lid]));

      // Índice por JID E por PN equivalente
      const porJid = new Map();
      for (const u of comRelacionamento) {
        porJid.set(u.idWhatsApp, u);
        const pn = lidParaPn[u.idWhatsApp];
        if (pn) porJid.set(pn, u);
      }

      // Detecta e limpa fantasmas
      const fantasmas = comRelacionamento.filter(u => {
        const parceiro = porJid.get(u.casadoCom);
        if (!parceiro) return true;
        const casadoComParceiro = parceiro.casadoCom;
        const lidEquivalente = pnParaLid[u.idWhatsApp] || lidParaPn[u.idWhatsApp];
        return casadoComParceiro !== u.idWhatsApp && casadoComParceiro !== lidEquivalente;
      });

      if (fantasmas.length) {
        const jidsFantasma = fantasmas.map(u => u.idWhatsApp);
        await Usuario.updateMany(
          { idWhatsApp: { $in: jidsFantasma } },
          { $unset: { casadoCom: '', casadoTipo: '', casadoDesde: '', casadoNamoroDesde: '', casadoCasamentoDesde: '' } }
        );
        console.log(`[Admin] Limpou ${fantasmas.length} relacionamento(s) fantasma(s).`);
      }

      // Só processa os válidos
      const validos = comRelacionamento.filter(u => {
        const parceiro = porJid.get(u.casadoCom);
        if (!parceiro) return false;
        const casadoComParceiro = parceiro.casadoCom;
        const lidEquivalente = pnParaLid[u.idWhatsApp] || lidParaPn[u.idWhatsApp];
        return casadoComParceiro === u.idWhatsApp || casadoComParceiro === lidEquivalente;
      });

      // Resolve nomes dos grupos
      const jidsGruposRel = [...new Set(comRelacionamento.map(u => u.casadoGrupo).filter(Boolean))];
      const nomesGruposRel = jidsGruposRel.length
        ? await CarteiraGrupo.aggregate([
            { $match: { idGrupo: { $in: jidsGruposRel } } },
            { $group: { _id: '$idGrupo', nomeCustom: { $max: '$nomeCustom' }, nomeGrupo: { $max: '$nomeGrupo' } } },
          ])
        : [];
      const nomesGruposRelMap = Object.fromEntries(
        nomesGruposRel.map(g => [g._id, nomeGrupo(g, g._id)])
      );

      // Resolve @lid → telefone real para todos os JIDs envolvidos
      const todosLidsRel = [...comRelacionamento.map(u => u.idWhatsApp), ...comRelacionamento.map(u => u.casadoCom)]
        .filter(j => j?.endsWith('@lid'));
      const lidMapsRel = await resolveIdentityMappings(todosLidsRel);
      const lidParaPnRel = Object.fromEntries(lidMapsRel.map(({ lid, pn }) => [lid, pn]));

      function telefoneExibicao(jid) {
        const pn = normalizarJid(lidParaPnRel[jid] || jid) || '';
        return pn.endsWith('@s.whatsapp.net') ? (extrairNumero(pn) || null) : null;
      }

      // Deduplica pares (A-B e B-A viram um só)
      const vistos = new Set();
      const relacionamentos = [];

      for (const u of validos) {
        const jidA  = u.idWhatsApp;
        const jidB  = u.casadoCom;
        const chave = [jidA, jidB].sort().join('|');
        if (vistos.has(chave)) continue;
        vistos.add(chave);

        const parceiro = porJid.get(jidB) || {};
        const [nomeA, nomeB] = await Promise.all([
          resolveDisplayName(jidA, null, {}, {
            preferredName: u.displayName || u.nome || u.username,
            fallback: 'Usuário',
          }),
          resolveDisplayName(jidB, null, {}, {
            preferredName: parceiro.displayName || parceiro.nome || parceiro.username,
            fallback: 'Usuário',
          }),
        ]);

        relacionamentos.push({
          jidA,
          jidB,
          nomeA,
          nomeB,
          telefoneA: telefoneExibicao(jidA),
          telefoneB: telefoneExibicao(jidB),
          tipo:      u.casadoTipo  || 'namoro',
          desde:     u.casadoDesde || null,
          namoroDesde: u.casadoNamoroDesde || null,
          casamentoDesde: u.casadoCasamentoDesde || null,
          idGrupo:   u.casadoGrupo || null,
          nomeGrupo: u.casadoGrupo
            ? (nomesGruposRelMap[u.casadoGrupo] || nomeGrupoFallback(u.casadoGrupo))
            : null,
          xp: 0,
        });
      }

      return res.json({ relacionamentos, fantasmasLimpos: fantasmas.length });
    } catch (err) {
      console.error('[API] GET /admin/relacionamentos:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // POST /api/admin/relacionamentos/encerrar
  // Encerra um relacionamento entre dois usuários.
  // Body: { jidA, jidB, idGrupo? }
  // ─────────────────────────────────────────────────────────────────────────────
  router.post('/admin/relacionamentos/encerrar', adminAuth, async (req, res) => {
    try {
      const { jidA, jidB } = req.body || {};
      if (!jidA || !jidB) return res.status(400).json({ error: 'jidA e jidB são obrigatórios.' });

      await Usuario.updateMany(
        { idWhatsApp: { $in: [jidA, jidB] } },
        { $unset: { casadoCom: '', casadoTipo: '', casadoDesde: '', casadoNamoroDesde: '', casadoCasamentoDesde: '' } }
      );

      return res.json({ ok: true });
    } catch (err) {
      console.error('[API] POST /admin/relacionamentos/encerrar:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
