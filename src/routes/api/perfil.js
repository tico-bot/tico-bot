'use strict';

module.exports = function registrarPerfil(router, {
  Usuario,
  CarteiraGrupo,
  ContratoTrabalho,
  normalizarJidUsuario,
  extrairNumero,
  resolveIdentityMappings,
  resolvePhoneAndJid,
  validarNomeExibicao,
  mapParaObjeto,
  calcularTotalMensagens,
  calcularTotalAcumulado,
  nomeExibicaoSeguro,
  telefoneExibicaoSeguro,
  calcularLevel,
  nomeGrupo,
  nomeGrupoFallback,
  gerarJidsTelefone,
  resolverJidsEquivalentes,
  resolverIdentidadesUsuario,
  auth,
}) {
  // ══════════════════════════════════════════════════════════════════════════════
  // ROTAS AUTENTICADAS (JWT de sessão)
  // ══════════════════════════════════════════════════════════════════════════════

  // GET /api/user/me
  router.get('/user/me', auth, async (req, res) => {
    try {
      const idWhatsApp = req.user.idWhatsApp;

      let carteiras = await CarteiraGrupo.find({ idWhatsApp }).sort({ xp: -1 }).lean();

      if (!carteiras.length) {
        const identidades = await resolverIdentidadesUsuario(idWhatsApp);
        const outrasIdentidades = identidades.filter(id => id !== idWhatsApp);
        if (outrasIdentidades.length) {
          carteiras = await CarteiraGrupo.find({ idWhatsApp: { $in: outrasIdentidades } }).sort({ xp: -1 }).lean();
        }
      }

      const usuario = await Usuario.findOne({ idWhatsApp }).lean();

      if (!usuario) return res.status(404).json({ error: 'Usuário não encontrado.' });

      // Os contadores podem estar divididos entre registros PN (@s.whatsapp.net)
      // e LID (@lid). Agrega todas as identidades ligadas antes de calcular o total.
      let identidadesUsuario = [idWhatsApp];
      let usuariosContadores = [];
      let carteirasContadoras = [];
      try {
        identidadesUsuario = await resolverJidsEquivalentes(idWhatsApp);
        [usuariosContadores, carteirasContadoras] = await Promise.all([
          Usuario.find({ idWhatsApp: { $in: identidadesUsuario } })
            .select('idWhatsApp mensagens quizPoints').lean(),
          CarteiraGrupo.find({
            idWhatsApp: { $in: identidadesUsuario },
            idGrupo: { $regex: /@g\.us$/ },
          }).select('idWhatsApp idGrupo mensagens quizPoints pet xp').lean(),
        ]);
      } catch (err) {
        console.warn('[API] Não foi possível consolidar contadores PN/LID:', err.message);
      }

      // Filtra APENAS carteiras de grupos válidos (terminados em @g.us)
      const carteirasGruposValidos = carteiras.filter(c => c.idGrupo && typeof c.idGrupo === 'string' && c.idGrupo.endsWith('@g.us'));

      // A progressão principal usa o XP global de Usuario; as carteiras continuam
      // sendo a fonte dos saldos e das estatísticas individuais de cada grupo.
      const xpGruposTotal = carteirasGruposValidos.reduce((s, c) => s + (c.xp ?? 0), 0);
      const xpSalvoUsuario = usuario.xp;
      const xpTotal = xpSalvoUsuario != null && Number.isFinite(Number(xpSalvoUsuario))
        ? Math.max(0, Number(xpSalvoUsuario))
        : xpGruposTotal;
      const goldTotal = carteirasGruposValidos.reduce((s, c) => s + (c.gold ?? 0), 0);
      // Soma registros de identidades equivalentes dentro de cada fonte, mas não
      // soma Usuario + carteiras entre si: ambas registram as mesmas mensagens.
      const mensagensTotal = calcularTotalMensagens({
        usuarios: usuariosContadores.length ? usuariosContadores : [usuario],
        carteiras: carteirasContadoras.length ? carteirasContadoras : carteirasGruposValidos,
        fallback: usuario.mensagens,
      });

      const levelGlobal = calcularLevel(xpTotal);

      // Mesma curva usada pelo CarteiraGrupo.incrementXp() e pelo !level.
      const xpInicioNivel = CarteiraGrupo.xpParaLevel(levelGlobal);
      const xpParaProximo = CarteiraGrupo.xpParaLevel(levelGlobal + 1);
      const xpNoNivel     = xpParaProximo - xpInicioNivel;
      const xpProgresso   = xpNoNivel > 0
        ? Math.min(100, Math.max(0, Math.floor(((xpTotal - xpInicioNivel) / xpNoNivel) * 100)))
        : 100;

      const posicaoResult = await CarteiraGrupo.aggregate([
        { $match: { idGrupo: { $regex: /@g\.us$/ } } },
        { $group: { _id: '$idWhatsApp', xpTotal: { $sum: '$xp' } } },
        { $match: { xpTotal: { $gt: xpGruposTotal } } },
        { $count: 'acima' },
      ]);
      const posicaoRanking = (posicaoResult[0]?.acima ?? 0) + 1;

      const jidsGruposMe = [...new Set(carteirasGruposValidos.map(c => c.idGrupo))];
      const nomesGruposMe = {};
      if (jidsGruposMe.length) {
        const GrupoConfig = require('../../models/GrupoConfig');
        const [docsNomes, configsNomes] = await Promise.all([
          CarteiraGrupo.aggregate([
            { $match: { idGrupo: { $in: jidsGruposMe } } },
            { $group: {
              _id:        '$idGrupo',
              nomeCustom: { $max: '$nomeCustom' },
              nomeGrupo:  { $max: '$nomeGrupo' },
            }},
          ]),
          GrupoConfig.find({ idGrupo: { $in: jidsGruposMe } })
            .select('idGrupo nomeGrupo nomeCustom')
            .lean(),
        ]);
        const configsPorJid = Object.fromEntries(configsNomes.map(c => [c.idGrupo, c]));
        for (const d of docsNomes) {
          const cfg = configsPorJid[d._id] || {};
          nomesGruposMe[d._id] = nomeGrupo({
            nomeCustom: cfg.nomeCustom || d.nomeCustom,
            nomeGrupo:  cfg.nomeGrupo || d.nomeGrupo,
          }, d._id);
        }
        // Também inclui grupos cujo nome só está salvo na configuração.
        for (const cfg of configsNomes) {
          if (!nomesGruposMe[cfg.idGrupo]) {
            nomesGruposMe[cfg.idGrupo] = nomeGrupo(cfg, cfg.idGrupo);
          }
        }
      }

      const contratosClt = jidsGruposMe.length
        ? await ContratoTrabalho.find({
          idGrupo: { $in: jidsGruposMe },
          funcionarioAliases: { $in: identidadesUsuario },
          status: 'ativo',
        }).select('idGrupo cargo empresaNome').lean()
        : [];
      const empregoCltPorGrupo = new Map(contratosClt.map(contrato => [
        contrato.idGrupo,
        contrato.cargo + ' — ' + contrato.empresaNome,
      ]));

      const grupos = carteirasGruposValidos.map(c => ({
        jid:          c.idGrupo,
        nome:         nomesGruposMe[c.idGrupo] || nomeGrupoFallback(c.idGrupo),
        xp:           c.xp           ?? 0,
        level:        calcularLevel(c.xp ?? 0),
        gold:         c.gold         ?? 0,
        mensagens:    c.mensagens    ?? 0,
        empregoAtual: empregoCltPorGrupo.get(c.idGrupo) || c.empregoAtual || null,
        varaEquipada: c.varaEquipada ?? null,
        statsPesca:   c.statsPesca   ?? null,
      }));

      // Resolve casamento / relacionamento detalhado
      let casamentoInfo = null;
      let casadoComResolvido = usuario.casadoCom ?? null;
      if (casadoComResolvido) {
        const identidadeParceiro = await resolvePhoneAndJid(casadoComResolvido);
        if (identidadeParceiro.pnJid) casadoComResolvido = identidadeParceiro.pnJid;
      }

      if (casadoComResolvido) {
        const parceiroNorm = normalizarJidUsuario(casadoComResolvido);
        // Um LID sem mapa é opaco: nunca fabricar variantes PN a partir de seus dígitos.
        const variantesParceiro = parceiroNorm?.endsWith('@s.whatsapp.net')
          ? gerarJidsTelefone(extrairNumero(parceiroNorm))
          : [];

        const [mapasParceiro, uParceiro] = await Promise.all([
          resolveIdentityMappings(variantesParceiro),
          Usuario.findOne({ idWhatsApp: { $in: [casadoComResolvido, ...variantesParceiro] } }).lean(),
        ]);

        const lidParceiro = mapasParceiro.find(m => variantesParceiro.includes(m.pn))?.lid || null;
        const parceiroFinal = uParceiro
          ?? (lidParceiro ? await Usuario.findOne({ idWhatsApp: lidParceiro }).lean() : null);

        const nomeParceiroReal = nomeExibicaoSeguro(parceiroFinal || {}, casadoComResolvido);
        const telParceiroReal  = telefoneExibicaoSeguro(parceiroFinal || {}, casadoComResolvido);

        let nomeGrupoCasamento = null;
        if (usuario.casadoGrupo && usuario.casadoGrupo.endsWith('@g.us')) {
          nomeGrupoCasamento = nomesGruposMe[usuario.casadoGrupo] || nomeGrupoFallback(usuario.casadoGrupo);
        }

        const desdeDate = usuario.casadoDesde ? new Date(usuario.casadoDesde) : null;
        let duracaoTxt = null;
        if (desdeDate && !isNaN(desdeDate)) {
          const diffMs = Date.now() - desdeDate.getTime();
          const diffDias = Math.floor(diffMs / (1000 * 60 * 60 * 24));
          if (diffDias < 1) duracaoTxt = 'Hoje';
          else if (diffDias < 30) duracaoTxt = `${diffDias} dia${diffDias > 1 ? 's' : ''}`;
          else {
            const diffMeses = Math.floor(diffDias / 30);
            const restoDias = diffDias % 30;
            if (diffMeses < 12) {
              duracaoTxt = `${diffMeses} mês${diffMeses > 1 ? 'es' : ''}${restoDias > 0 ? ` e ${restoDias}d` : ''}`;
            } else {
              const anos = Math.floor(diffMeses / 12);
              const m = diffMeses % 12;
              duracaoTxt = `${anos} ano${anos > 1 ? 's' : ''}${m > 0 ? ` e ${m}m` : ''}`;
            }
          }
        }

        casamentoInfo = {
          ativo: true,
          idWhatsApp: casadoComResolvido,
          nomeParceiro: nomeParceiroReal,
          telefoneParceiro: telParceiroReal,
          tipo: usuario.casadoTipo || 'casamento',
          desde: usuario.casadoDesde || null,
          duracao: duracaoTxt,
          idGrupo: usuario.casadoGrupo || null,
          nomeGrupo: nomeGrupoCasamento,
        };
      }

      // Pet é salvo nas CarteiraGrupo por grupo; Usuario.pet pode ser apenas um
      // subdocumento vazio do schema. Procura também os aliases PN/LID associados.
      const petGlobal = usuario.pet && (usuario.pet.name || usuario.pet.nome) ? usuario.pet : null;
      const carteirasParaPet = (carteirasContadoras.length ? carteirasContadoras : carteirasGruposValidos)
        .filter(c => c.pet && (c.pet.name || c.pet.nome))
        .sort((a, b) => (Number(b.xp) || 0) - (Number(a.xp) || 0));
      const legacyPets=require('../../config/tico-creatures/legado').petsLegadoAtivo();
      const petResolvido = legacyPets?(petGlobal || carteirasParaPet[0]?.pet || null):null;
      let creatureCompanion=null;
      if(!legacyPets){try{creatureCompanion=await require('../../utils/games/tico-creatures/perfil').consultarCompanheiroPerfil(idWhatsApp,carteirasGruposValidos.map(c=>c.idGrupo));}catch(error){console.warn('[Perfil] Companheiro indisponível.');}}

      // Pontos globais podem ter sido gravados sob o outro identificador PN/LID.
      // A contagem dos documentos User e das carteiras é comparada, não somada entre fontes.
      const quizPointsTotal = calcularTotalAcumulado({
        usuarios: usuariosContadores.length ? usuariosContadores : [usuario],
        carteiras: carteirasContadoras.length ? carteirasContadoras : carteirasGruposValidos,
        campo: 'quizPoints',
        fallback: usuario.quizPoints,
      });

      // O gráfico de progressão usa o histórico global do usuário. Só recorre
      // aos históricos das carteiras em documentos antigos sem histórico global.
      const xpHistoryUsuario = {};
      for (const [k, v] of Object.entries(mapParaObjeto(usuario.xpHistory ?? {}))) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(Number(v))) {
          xpHistoryUsuario[k] = Number(v);
        }
      }
      const xpHistoryGrupos = {};
      for (const c of carteirasGruposValidos) {
        for (const [k, v] of Object.entries(mapParaObjeto(c.xpHistory ?? {}))) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(Number(v))) {
            xpHistoryGrupos[k] = (xpHistoryGrupos[k] ?? 0) + Number(v);
          }
        }
      }
      const xpHistoryLimpo = Object.keys(xpHistoryUsuario).length > 0
        ? xpHistoryUsuario
        : xpHistoryGrupos;

      const nomeResolvido = [usuario.displayName, usuario.nome, usuario.username, carteirasGruposValidos[0]?.nome]
        .map(valor => validarNomeExibicao(valor, [idWhatsApp]))
        .find(Boolean) || null;
      const telefoneResolvido = telefoneExibicaoSeguro(usuario, idWhatsApp);


      const cosmeticTitle=await require('../../services/tico-achievement-service').achievements.publicTitle(idWhatsApp);
      return res.json({
        cosmeticTitle,
        nome:        nomeResolvido,
        username:    usuario.username || null,
        profileId:    usuario.uid || null,
        displayName: usuario.displayName || null,
        // E-mail é dado privado: links temporários do WhatsApp não o recebem.
        email:        req.user.tokenType === 'profile' ? null : (usuario.email || null),
        telefone:    telefoneResolvido,
        mostrarTelefonePublico: usuario.mostrarTelefonePublico !== false,
        bio:         usuario.bio || '',
        criadoEm:    usuario.createdAt || null,
        atualizadoEm: usuario.updatedAt || null,

        xp:         xpTotal,
        level:      levelGlobal,
        gold:       goldTotal,
        mensagens:  mensagensTotal,
        quizPoints: quizPointsTotal,
        xpParaProximo,
        xpInicioNivel,
        xpProgresso,
        posicaoRanking,

        xpHistory:        xpHistoryLimpo,
        atividadeSemanal: usuario.atividadeSemanal || [0, 0, 0, 0, 0, 0, 0],
        inventory:        mapParaObjeto(usuario.inventory ?? {}),
        goldHistory:      (usuario.goldHistory || []).slice(-20),

        pet:              petResolvido,
        creaturesMode: !legacyPets,
        creatureCompanion,

        // Dados completos de relacionamento
        casamento:        casamentoInfo,
        casadoCom:        casadoComResolvido,
        nomeParceiro:     casamentoInfo?.nomeParceiro ?? null,
        casadoTipo:       usuario.casadoTipo ?? null,
        casadoDesde:      usuario.casadoDesde ?? null,

        grupos,
      });
    } catch (err) {
      console.error('[API] GET /user/me:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
