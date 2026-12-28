'use strict';

module.exports = function registrarAdminSaldos(router, {
  Usuario,
  CarteiraGrupo,
  normalizarJidUsuario,
  getCarteira,
  transferirGold,
  mapParaObjeto,
  resolverJidsEquivalentes,
  resolverIdentidadesUsuario,
  resolverIdWhatsApp,
  validarEscopoCarteiraAdmin,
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
  router.patch('/admin/usuario/:idWhatsApp/gold', adminAuth, async (req, res) => {
    try {
      const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
      const idUsuario = normalizarJidUsuario(termoOriginal);
      if (!idUsuario) {
        return res.status(400).json({ error: 'Identificador inválido. Use um telefone numérico, @s.whatsapp.net ou @lid.' });
      }

      const { idGrupo, valor, operacao } = req.body || {};
      const eGlobal = !idGrupo || idGrupo === 'global';

      if (!Number.isFinite(valor) || valor < 0)
        return res.status(400).json({ error: 'valor deve ser um número não negativo.' });
      const op = (operacao || 'dar').toLowerCase();
      if (!['dar', 'remover', 'definir', 'set'].includes(op))
        return res.status(400).json({ error: 'operacao deve ser "dar", "remover" ou "definir".' });

      const jidsBusca = await resolverJidsEquivalentes(idUsuario);
      const jidNorm   = jidsBusca[0] || idUsuario;

      if (!eGlobal) {
        if (!await validarEscopoCarteiraAdmin(jidNorm, idGrupo)) {
          return res.status(409).json({ error: 'Carteiras com identidade ambígua. Nenhum saldo foi alterado.' });
        }
        await getCarteira(jidNorm, idGrupo);

        let update = {};
        if (op === 'dar') {
          update = {
            $inc: { gold: valor },
            $push: { goldHistory: { $each: [{ type: 'recebido', item: 'Ajuste Admin', amount: valor, date: new Date() }], $slice: -50 } }
          };
        } else if (op === 'remover') {
          update = {
            $inc: { gold: -valor },
            $push: { goldHistory: { $each: [{ type: 'gasto', item: 'Ajuste Admin', amount: valor, date: new Date() }], $slice: -50 } }
          };
        } else {
          update = { $set: { gold: valor } };
        }

        const resUpdate = await CarteiraGrupo.updateMany(
          { idWhatsApp: { $in: jidsBusca }, idGrupo },
          update
        );

        if (resUpdate.matchedCount === 0) {
          const primaryJid = jidsBusca[0] || jidNorm;
          await CarteiraGrupo.findOneAndUpdate(
            { idWhatsApp: primaryJid, idGrupo },
            update,
            { upsert: true, returnDocument: 'after' }
          );
        }

        let updateUsuario = {};
        if (op === 'dar') updateUsuario = { $inc: { gold: valor } };
        else if (op === 'remover') updateUsuario = { $inc: { gold: -valor } };
        else updateUsuario = { $set: { gold: valor } };
        await Usuario.updateMany({ idWhatsApp: { $in: jidsBusca } }, updateUsuario);

        const carteira = await CarteiraGrupo.findOne({ idWhatsApp: { $in: jidsBusca }, idGrupo }).lean();

        return res.json({ ok: true, idWhatsApp: jidsBusca[0], goldAtual: carteira?.gold ?? valor });
      }
    } catch (err) {
      console.error('[API] PATCH /admin/usuario/gold:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // Zera o saldo local de um usuário em todos os grupos.
  router.delete('/admin/usuario/:idWhatsApp/gold/reset', adminAuth, async (req, res) => {
    try {
      const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
      const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
      if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });
      const jidNorm = jidsBusca[0];
      const [resultadoCarteira, resultadoUsuario] = await Promise.all([
        CarteiraGrupo.updateMany({ idWhatsApp: { $in: jidsBusca } }, { $set: { gold: 0 } }),
        Usuario.updateMany({ idWhatsApp: { $in: jidsBusca } }, { $set: { gold: 0 } }),
      ]);
      if (!resultadoCarteira.matchedCount && !resultadoUsuario.matchedCount) {
        return res.status(404).json({ error: 'Nenhuma carteira encontrada para esse usuário.' });
      }
      return res.json({ ok: true, gruposAtualizados: resultadoCarteira.modifiedCount });
    } catch (err) {
      console.error('[API] DELETE /admin/usuario/gold/reset:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // POST /api/admin/gold/transferir
  // Transfere gold de um usuário (origem) para outro (destino) dentro do mesmo grupo.
  //
  // Body: { idGrupo, idOrigem, idDestino, valor }
  // ─────────────────────────────────────────────────────────────────────────────
  router.post('/admin/gold/transferir', adminAuth, async (req, res) => {
    try {
      const { idGrupo, idOrigem, idDestino, valor } = req.body || {};

      if (!idGrupo)
        return res.status(400).json({ error: 'idGrupo é obrigatório.' });
      if (!idOrigem || !idDestino)
        return res.status(400).json({ error: 'idOrigem e idDestino são obrigatórios.' });
      if (!Number.isFinite(valor) || valor <= 0)
        return res.status(400).json({ error: 'valor deve ser um número positivo.' });

      const [jidsOrigem, jidsDestino] = await Promise.all([
        resolverIdentidadesUsuario(idOrigem),
        resolverIdentidadesUsuario(idDestino),
      ]);
      if (!jidsOrigem.length || !jidsDestino.length) {
        return res.status(400).json({ error: 'Origem ou destino contém um identificador inválido.' });
      }

      if (jidsOrigem.some(j => jidsDestino.includes(j)))
        return res.status(400).json({ error: 'Origem e destino não podem ser o mesmo usuário.' });

      const [origemSelecionada, destinoSelecionado] = await Promise.all([
        resolverIdWhatsApp(idOrigem, idGrupo),
        resolverIdWhatsApp(idDestino, idGrupo),
      ]);
      if (!origemSelecionada || !destinoSelecionado || !jidsOrigem.includes(origemSelecionada) ||
          !jidsDestino.includes(destinoSelecionado)) {
        return res.status(409).json({ error: 'Não foi possível confirmar as carteiras selecionadas.' });
      }
      if (!await validarEscopoCarteiraAdmin(origemSelecionada, idGrupo) ||
          !await validarEscopoCarteiraAdmin(destinoSelecionado, idGrupo)) {
        return res.status(409).json({ error: 'Carteiras com identidade ambígua. Nenhum saldo foi alterado.' });
      }
      // Verifica saldo da origem.
      const carteiraOrigem = await getCarteira(origemSelecionada, idGrupo);
      if (!carteiraOrigem)
        return res.status(404).json({ error: 'Carteira de origem não encontrada.' });
      if ((carteiraOrigem.gold || 0) < valor)
        return res.status(400).json({ error: `Saldo insuficiente. Origem tem ${carteiraOrigem.gold || 0}.` });

      const { de, para } = await transferirGold(
        origemSelecionada,
        destinoSelecionado,
        idGrupo,
        valor,
        'Transferência Admin',
      );

      return res.json({
        ok: true,
        goldOrigem: de.gold,
        goldDestino: para.gold,
      });
    } catch (err) {
      console.error('[API] POST /admin/gold/transferir:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
