'use strict';
const {petsLegadoAtivo,itemPetLegado}=require('../../config/tico-creatures/legado');
const {ITENS_LOJA}=require('../../config/economia');
function isOldPetKey(key){const k=String(key||'').trim().toLowerCase();return Object.entries(ITENS_LOJA).some(([id,v])=>itemPetLegado(v)&&(id===k||String(v.nome||'').toLowerCase()===k));}

module.exports = function registrarAdminInventario(router, {
  Usuario,
  CarteiraGrupo,
  resolverDestinoInventarioAdmin,
  listarInventarioAdmin,
  resolverIdentidadesUsuario,
  resolverIdWhatsApp,
  adminAuth,
}) {
  // ─────────────────────────────────────────────────────────────────────────────
  // PATCH /api/admin/usuario/:idWhatsApp/level
  // Define level E xp de um usuário em um grupo específico (ambos juntos).
  // Body: { idGrupo, level, xp }
  // ─────────────────────────────────────────────────────────────────────────────
  router.patch('/admin/usuario/:idWhatsApp/level', adminAuth, async (req, res) => {
    try {
      const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
      const { idGrupo, level, xp } = req.body || {};

      if (level != null && (!Number.isInteger(level) || level < 1))
        return res.status(400).json({ error: 'level deve ser um inteiro >= 1.' });
      if (xp != null && (!Number.isFinite(xp) || xp < 0))
        return res.status(400).json({ error: 'xp deve ser um número >= 0.' });

      const updateData = {};
      if (level != null) updateData.level = level;
      if (xp != null) updateData.xp = xp;

      if (!Object.keys(updateData).length)
        return res.status(400).json({ error: 'Informe level ou xp para atualizar.' });

      const eGlobal = !idGrupo || idGrupo === 'global';

      if (!eGlobal) {
        const idWhatsApp = await resolverIdWhatsApp(termoOriginal, idGrupo);
        if (!idWhatsApp) return res.status(400).json({ error: 'Identificador inválido.' });
        const carteira = await CarteiraGrupo.findOneAndUpdate(
          { idWhatsApp, idGrupo },
          { $set: updateData },
          { returnDocument: 'after', upsert: true }
        ).lean();

        return res.json({ ok: true, idWhatsApp, idGrupo, level: carteira.level, xp: carteira.xp });
      } else {
        const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
        if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });
        const jidNorm = jidsBusca[0];

        const [resCarteiras] = await Promise.all([
          CarteiraGrupo.updateMany(
            { idWhatsApp: { $in: jidsBusca }, idGrupo: { $regex: /@g\.us$/ } },
            { $set: updateData }
          ),
          Usuario.updateMany(
            { idWhatsApp: { $in: jidsBusca } },
            { $set: updateData }
          )
        ]);

        return res.json({ ok: true, idWhatsApp: jidNorm, gruposAtualizados: resCarteiras.modifiedCount });
      }
    } catch (err) {
      console.error('[API] PATCH /admin/usuario/level:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/admin/usuario/:idWhatsApp/inventario?idGrupo=xxx
  // Retorna os inventários reais do usuário e da carteira do grupo.
  router.get('/admin/usuario/:idWhatsApp/inventario', adminAuth, async (req, res) => {
    try {
      const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
      const idGrupo = String(req.query.idGrupo || 'global');
      const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
      if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });

      const usuario = await Usuario.findOne({ idWhatsApp: { $in: jidsBusca } })
        .select('inventory')
        .lean();

      if (idGrupo === 'global') {
        return res.json({ inventario: listarInventarioAdmin(usuario, null, { incluirGlobal: true }) });
      }
      if (!idGrupo.endsWith('@g.us')) return res.status(400).json({ error: 'Grupo inválido.' });

      const idWhatsApp = await resolverIdWhatsApp(termoOriginal, idGrupo);
      if (!idWhatsApp) return res.status(400).json({ error: 'Identificador inválido.' });
      const carteira = await CarteiraGrupo.findOne({ idWhatsApp, idGrupo })
        .select('inventario itensPets itensPesca itensRoubo itensRouboBanco itensSec')
        .lean();

      return res.json({
        inventario: listarInventarioAdmin(usuario, carteira, { incluirGlobal: true }),
      });
    } catch (err) {
      console.error('[API] GET /admin/usuario/inventario:', err);
      return res.status(500).json({ error: 'Não foi possível carregar os inventários deste usuário.' });
    }
  });

  // POST /api/admin/usuario/:idWhatsApp/inventario
  // Body: { idGrupo, area, item (chave do catálogo), quantidade, nome? }
  router.post('/admin/usuario/:idWhatsApp/inventario', adminAuth, async (req, res) => {
    try {
      const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
      const { idGrupo, area, item, nome, quantidade } = req.body || {};
      const qtd = Number(quantidade);

      if (!Number.isSafeInteger(qtd) || qtd < 1 || qtd > 1_000_000) {
        return res.status(400).json({ error: 'quantidade deve ser um inteiro entre 1 e 1000000.' });
      }
      if (typeof item !== 'string' || !item.trim()) {
        return res.status(400).json({ error: 'Selecione um item válido.' });
      }

      const destino = resolverDestinoInventarioAdmin(area, item, nome);
      if (!destino) {
        return res.status(400).json({ error: 'O item não pertence à área escolhida ou não existe no catálogo atual.' });
      }

      const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
      if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });

      if(!petsLegadoAtivo()&&(destino.campo==='itensPets'||isOldPetKey(destino.key)))return res.status(409).json({error:'Acervo antigo preservado; edição indisponível.'});
      if (destino.escopo === 'global') {
        const usuario = await Usuario.findOneAndUpdate(
          { idWhatsApp: { $in: jidsBusca } },
          { $inc: { [`inventory.${destino.key}`]: qtd } },
          { returnDocument: 'after' }
        ).select('idWhatsApp inventory').lean();
        if (!usuario) return res.status(404).json({ error: 'Perfil do usuário não encontrado.' });

        return res.json({
          ok: true,
          nome: destino.nome,
          quantidade: qtd,
          escopo: 'global',
          inventario: listarInventarioAdmin(usuario, null, { incluirGlobal: true }),
        });
      }

      if (!idGrupo || idGrupo === 'global' || !String(idGrupo).endsWith('@g.us')) {
        return res.status(400).json({ error: 'Este item pertence ao inventário de um grupo. Selecione um grupo antes de adicionar.' });
      }

      const idWhatsApp = await resolverIdWhatsApp(termoOriginal, idGrupo);
      if (!idWhatsApp) return res.status(400).json({ error: 'Identificador inválido.' });
      const carteira = await CarteiraGrupo.findOneAndUpdate(
        { idWhatsApp, idGrupo },
        { $inc: { [`${destino.campo}.${destino.key}`]: qtd } },
        { returnDocument: 'after', upsert: true }
      ).select('inventario itensPets itensPesca itensRoubo itensRouboBanco itensSec').lean();

      const usuario = await Usuario.findOne({ idWhatsApp: { $in: jidsBusca } })
        .select('inventory').lean();
      return res.json({
        ok: true,
        nome: destino.nome,
        quantidade: qtd,
        escopo: 'grupo',
        inventario: listarInventarioAdmin(usuario, carteira, { incluirGlobal: true }),
      });
    } catch (err) {
      console.error('[API] POST /admin/usuario/inventario:', err);
      return res.status(500).json({ error: 'Não foi possível adicionar o item ao inventário.' });
    }
  });

  // DELETE /api/admin/usuario/:idWhatsApp/inventario
  // Body: { idGrupo, area, item (chave técnica) }
  router.delete('/admin/usuario/:idWhatsApp/inventario', adminAuth, async (req, res) => {
    try {
      const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
      const { idGrupo, area, item } = req.body || {};
      if (typeof item !== 'string' || !item.trim()) {
        return res.status(400).json({ error: 'Selecione um item válido.' });
      }

      const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
      if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });

      if(!petsLegadoAtivo()&&isOldPetKey(item))return res.status(409).json({error:'Acervo antigo preservado; edição indisponível.'});
      // Itens personalizados criados pela versão anterior do painel podiam ter
      // sido guardados com o nome digitado (incluindo espaços) como chave literal.
      if (area === '__personalizado__') {
        const chavePersonalizada = item.trim();
        if (!chavePersonalizada || chavePersonalizada.length > 100 || chavePersonalizada.includes('.') || chavePersonalizada.startsWith('$')) {
          return res.status(400).json({ error: 'Nome de item personalizado inválido.' });
        }
        await Usuario.updateOne(
          { idWhatsApp: { $in: jidsBusca } },
          { $unset: { [`inventory.${chavePersonalizada}`]: '' } }
        );
        return res.json({ ok: true });
      }

      // Compatibilidade com itens genéricos criados pelas versões antigas do painel.
      if (!area || area === '__legado__') {
        const nomeItem = item.trim();
        if (nomeItem.includes('.') || nomeItem.startsWith('$')) {
          return res.status(400).json({ error: 'Nome de item legado inválido.' });
        }
        if (!idGrupo || idGrupo === 'global') {
          const usuarioAtual = await Usuario.findOne({ idWhatsApp: { $in: jidsBusca } }).select('inventory').lean();
          if (Array.isArray(usuarioAtual?.inventory)) {
            await Usuario.updateOne({ idWhatsApp: { $in: jidsBusca } }, { $pull: { inventory: { nome: nomeItem } } });
          } else {
            await Usuario.updateOne({ idWhatsApp: { $in: jidsBusca } }, { $unset: { [`inventory.${nomeItem}`]: '' } });
          }
          return res.json({ ok: true });
        }
        if (!String(idGrupo).endsWith('@g.us')) return res.status(400).json({ error: 'Grupo inválido.' });
        const idWhatsApp = await resolverIdWhatsApp(termoOriginal, idGrupo);
        const carteiraAtual = await CarteiraGrupo.findOne({ idWhatsApp, idGrupo }).select('inventario').lean();
        if (Array.isArray(carteiraAtual?.inventario)) {
          await CarteiraGrupo.updateOne({ idWhatsApp, idGrupo }, { $pull: { inventario: { nome: nomeItem } } });
        } else {
          await CarteiraGrupo.updateOne({ idWhatsApp, idGrupo }, { $unset: { [`inventario.${nomeItem}`]: '' } });
        }
        return res.json({ ok: true });
      }

      const destino = resolverDestinoInventarioAdmin(area, item, item);
      if (!destino) return res.status(400).json({ error: 'O item não pertence à área escolhida.' });

      if(!petsLegadoAtivo()&&(destino.campo==='itensPets'||isOldPetKey(destino.key)))return res.status(409).json({error:'Acervo antigo preservado; edição indisponível.'});
      if (destino.escopo === 'global') {
        await Usuario.updateOne(
          { idWhatsApp: { $in: jidsBusca } },
          { $unset: { [`inventory.${destino.key}`]: '' } }
        );
        return res.json({ ok: true });
      }

      if (!idGrupo || idGrupo === 'global' || !String(idGrupo).endsWith('@g.us')) {
        return res.status(400).json({ error: 'Selecione o grupo ao qual este item pertence.' });
      }
      const idWhatsApp = await resolverIdWhatsApp(termoOriginal, idGrupo);
      if (!idWhatsApp) return res.status(400).json({ error: 'Identificador inválido.' });
      await CarteiraGrupo.updateOne(
        { idWhatsApp, idGrupo },
        { $unset: { [`${destino.campo}.${destino.key}`]: '' } }
      );
      return res.json({ ok: true });
    } catch (err) {
      console.error('[API] DELETE /admin/usuario/inventario:', err);
      return res.status(500).json({ error: 'Não foi possível remover o item do inventário.' });
    }
  });
};
