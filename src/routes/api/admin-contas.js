'use strict';

module.exports = function registrarAdminContas(router, {
  crypto,
  jwt,
  Usuario,
  CarteiraGrupo,
  ContratoTrabalho,
  normalizarJidUsuario,
  resolveIdentityAliases,
  mapParaObjeto,
  somarMap,
  nomeExibicaoSeguro,
  telefoneExibicaoSeguro,
  calcularLevel,
  nomeGrupo,
  nomeGrupoFallback,
  getJwtSecret,
  CONTAS_KEY,
  ADMIN_BOOTSTRAP_EMAIL,
  ADMIN_BOOTSTRAP_PHONE,
  compararChaveSegura,
  adminAuth,
  rateLimitAdminLoginIdentificador,
  bcrypt,
  DUMMY_PASSWORD_HASH,
}) {
  // ══════════════════════════════════════════════════════════════════════════════
  // ROTAS ADMIN — login individual por email/senha e permissão persistida no usuário.
  // ══════════════════════════════════════════════════════════════════════════════

  router.post('/admin/login', rateLimitAdminLoginIdentificador, async (req, res) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = req.body?.password;
      if (!email || email.length > 254 || typeof password !== 'string' || !password || password.length > 128) {
        return res.status(400).json({ error: 'Email e senha são obrigatórios.' });
      }

      const conta = await Usuario.findOne({ email }).lean();
      const hash = conta?.passwordHash || DUMMY_PASSWORD_HASH;
      const senhaCorreta = await bcrypt.compare(password, hash);
      if (!conta || !conta.passwordHash || !senhaCorreta || conta.banido) {
        return res.status(401).json({ error: 'Email ou senha incorretos, ou conta sem permissão administrativa.' });
      }

      let tokenVersion = Number(conta.tokenVersion || 0);
      let role = conta.role || 'user';
      const telefoneConta = String(conta.telefone || conta.idWhatsApp || '').replace(/\D/g, '');
      const bootstrapCorresponde = ADMIN_BOOTSTRAP_EMAIL
        && ADMIN_BOOTSTRAP_PHONE
        && email === ADMIN_BOOTSTRAP_EMAIL
        && telefoneConta === ADMIN_BOOTSTRAP_PHONE;

      if (role !== 'admin' && bootstrapCorresponde) {
        const promovida = await Usuario.findOneAndUpdate(
          { idWhatsApp: conta.idWhatsApp, role: { $ne: 'admin' }, tokenVersion },
          { $set: { role: 'admin' }, $inc: { tokenVersion: 1 } },
          { returnDocument: 'after', runValidators: true },
        ).select('idWhatsApp role tokenVersion').lean();
        if (!promovida) return res.status(409).json({ error: 'Não foi possível ativar o primeiro administrador. Tente novamente.' });
        role = 'admin';
        tokenVersion = Number(promovida.tokenVersion || tokenVersion + 1);
      }

      if (role !== 'admin') {
        return res.status(403).json({ error: 'Esta conta não possui permissão administrativa.' });
      }

      const sessionId = crypto.randomUUID();
      const token = jwt.sign(
        { idWhatsApp: conta.idWhatsApp, tokenVersion, tokenType: 'admin-session', role: 'admin', sessionId },
        getJwtSecret(),
        { expiresIn: '1h' },
      );
      return res.json({ token, expiresIn: 3600 });
    } catch (err) {
      console.error('[API] POST /admin/login:', err);
      return res.status(500).json({ error: 'Não foi possível iniciar a sessão administrativa.' });
    }
  });

  router.get('/admin/verify', adminAuth, (req, res) => {
    return res.json({ ok: true, expiresAt: req.admin.exp * 1000 });
  });

  router.get('/admin/verify-contas', adminAuth, (req, res) => {
    if (!CONTAS_KEY) return res.status(503).json({ error: 'A autorização separada para Contas não está configurada no servidor.' });
    const chave = req.headers['x-contas-key'];
    if (!compararChaveSegura(chave, CONTAS_KEY)) return res.status(401).json({ error: 'Chave inválida.' });
    const token = jwt.sign(
      { tokenType: 'admin-accounts', adminSessionId: req.admin.sessionId },
      getJwtSecret(),
      { expiresIn: '15m' },
    );
    return res.json({ ok: true, token, expiresIn: 900 });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/admin/usuarios
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/admin/usuarios', adminAuth, async (req, res) => {
    try {
      const todos = await Usuario
        .find({})
        .select('nome displayName username telefone idWhatsApp warnings banido')
        .lean();

      const comWarns = todos
        .map(u => ({
          nome:          nomeExibicaoSeguro(u, u.idWhatsApp),
          telefone:      telefoneExibicaoSeguro(u, u.idWhatsApp),
          idWhatsApp:    u.idWhatsApp,
          warns:         somarMap(u.warnings),
          warnsPorGrupo: mapParaObjeto(u.warnings),
          banido:        !!u.banido,
        }))
        .filter(u => u.warns > 0 || u.banido)
        .sort((a, b) => b.warns - a.warns);

      return res.json({ usuarios: comWarns });
    } catch (err) {
      console.error('[API] GET /admin/usuarios:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/admin/usuario/:idWhatsApp
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/admin/usuario/:idWhatsApp', adminAuth, async (req, res) => {
    try {
      const termo = decodeURIComponent(req.params.idWhatsApp);
      const jidNorm = normalizarJidUsuario(termo);
      if (!jidNorm) return res.status(400).json({ error: 'Identificador inválido.' });
      // Dígitos de @lid jamais viram variantes @s.whatsapp.net.
      const jidsBusca = await resolveIdentityAliases([jidNorm], { includeBrazilianVariants: true });

      let carteiras = await CarteiraGrupo.find({ idWhatsApp: { $in: jidsBusca } }).sort({ xp: -1 }).lean();
      const usuario = await Usuario.findOne({ idWhatsApp: { $in: jidsBusca } }).lean();

      if (!usuario && !carteiras.length)
        return res.status(404).json({ error: 'Usuário não encontrado.' });

      // Filtra carteiras apenas de grupos válidos (@g.us)
      carteiras = carteiras.filter(c => c.idGrupo && typeof c.idGrupo === 'string' && c.idGrupo.endsWith('@g.us'));

      const xpTotal        = carteiras.reduce((s, c) => s + (c.xp        ?? 0), 0);
      const goldTotal      = carteiras.reduce((s, c) => s + (c.gold      ?? 0), 0);
      const mensagensTotal = carteiras.reduce((s, c) => s + (c.mensagens ?? 0), 0);
      const levelGlobal    = calcularLevel(xpTotal);

      // Resolve nomes dos grupos usando agregação
      const jidsGrupos = carteiras.map(c => c.idGrupo);
      const gruposDocs = jidsGrupos.length
        ? await CarteiraGrupo.aggregate([
            { $match: { idGrupo: { $in: jidsGrupos } } },
            { $group: { _id: '$idGrupo', nomeCustom: { $max: '$nomeCustom' }, nomeGrupo: { $max: '$nomeGrupo' } } }
          ])
        : [];
      const nomesMap = Object.fromEntries(gruposDocs.map(g => [g._id, nomeGrupo(g, g._id)]));

      const contratosClt = carteiras.length
        ? await ContratoTrabalho.find({
          idGrupo: { $in: jidsGrupos },
          funcionarioAliases: { $in: jidsBusca },
          status: 'ativo',
        }).select('idGrupo cargo empresaNome').lean()
        : [];
      const empregoCltPorGrupo = new Map(contratosClt.map(contrato => [
        contrato.idGrupo,
        contrato.cargo + ' — ' + contrato.empresaNome,
      ]));

      const grupos = carteiras.map(c => ({
        idGrupo:      c.idGrupo,
        nomeGrupo:    nomesMap[c.idGrupo] || nomeGrupoFallback(c.idGrupo),
        xp:           c.xp           ?? 0,
        level:        c.level        ?? 1,
        gold:         c.gold         ?? 0,
        mensagens:    c.mensagens    ?? 0,
        empregoAtual: empregoCltPorGrupo.get(c.idGrupo) || c.empregoAtual || null,
      }));

      const nomeAdmin     = nomeExibicaoSeguro(usuario || carteiras[0] || {}, usuario?.idWhatsApp || jidNorm);
      const telefoneAdmin = telefoneExibicaoSeguro(usuario || {}, jidsBusca.find(id => id.endsWith('@s.whatsapp.net')) || jidNorm);

      return res.json({
        usuario: {
          idWhatsApp: usuario?.idWhatsApp || jidsBusca[0],
          nome:       nomeAdmin,
          telefone:   telefoneAdmin,
          xp:         xpTotal,
          level:      levelGlobal,
          gold:       goldTotal,
          mensagens:  mensagensTotal,
          grupos,
        }
      });
    } catch (err) {
      console.error('[API] GET /admin/usuario/:id:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
