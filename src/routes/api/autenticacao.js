'use strict';

module.exports = function registrarAutenticacao(router, {
  crypto,
  jwt,
  Usuario,
  normalizarJidUsuario,
  normalizarJidComDominio,
  resolveIdentityMappings,
  authInput,
  rateLimit,
  ipKeyGenerator,
  gerarVariantesNumero,
  getJwtSecret,
  auth,
  bcrypt,
  OtpCadastro,
  parseNumeroWhatsApp,
  encontrarUsuarioPorNumero,
  DUMMY_PASSWORD_HASH,
  legalRelease,
}) {
  const { hashOtpCode, consumeOtp } = require('../../utils/otp');

  // Limites de autenticação. Os limites por IP complementam a limitação por código OTP.
  const rateLimitCadastro = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 5,
    keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'),
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Muitas tentativas de cadastro. Tente novamente em 1 hora.' }),
  });
  const rateLimitRecuperacao = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'),
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Muitas tentativas de recuperação. Aguarde 15 minutos.' }),
  });
  const rateLimitLogin = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'),
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: (req, res) => res.status(429).json({ error: 'Muitas tentativas de login. Aguarde 15 minutos.' }),
  });
  // Also rate-limit failed login attempts by identifier, not only by IP. This makes
  // simple IP rotation less useful for guessing one account's password. The key is
  // a one-way digest so usernames/emails/phone numbers are not kept in the limiter map.
  const rateLimitLoginIdentificador = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: req => {
      const identificador = String(req.body?.identifier ?? req.body?.username ?? '').trim().toLowerCase();
      return identificador
        ? `login:${crypto.createHash('sha256').update(identificador).digest('hex')}`
        : ipKeyGenerator(req.ip || '0.0.0.0');
    },
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: (req, res) => res.status(429).json({
      error: 'Muitas tentativas para esta identificação. Aguarde 15 minutos antes de tentar novamente.'
    }),
  });

  const rateLimitOtp = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 3,
    keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'),
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Muitas solicitações de código. Aguarde 5 minutos.' }),
  });
  const rateLimitResetPassword = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'),
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: (req, res) => res.status(429).json({ error: 'Muitas tentativas de alteração de senha. Aguarde 15 minutos.' }),
  });

  const OTP_RESPOSTA_GENERICA = {
    ok: true,
    message: 'Se o número estiver associado a um perfil elegível, você receberá um código no WhatsApp privado.',
  };
  const OTP_ERRO_GENERICO = 'Código inválido ou expirado, ou dados não conferem. Solicite um novo código e tente novamente.';

  function idsOtpRelacionados(usuarioId, variantesPn, lidMap) {
    return [...new Set([
      normalizarJidUsuario(usuarioId),
      ...(variantesPn || []).map(normalizarJidUsuario),
      normalizarJidComDominio(lidMap?.lid, 'lid'),
      normalizarJidComDominio(lidMap?.pn, 's.whatsapp.net'),
    ].filter(Boolean))];
  }

  async function liberarOtpAposFalha(id) {
    if (!id) return;
    try {
      await OtpCadastro.updateOne(
        { _id: id, usado: true, expiresAt: { $gt: new Date() }, tentativas: { $lt: 5 } },
        { $set: { usado: false } },
      );
    } catch (err) {
      console.error('[API] Não foi possível liberar OTP após falha:', err.message);
    }
  }

  // POST /api/auth/otp/enviar
  router.post('/auth/otp/enviar', rateLimitOtp, async (req, res) => {
    try {
      const digitosBase = parseNumeroWhatsApp(req.body?.idWhatsApp);
      if (!digitosBase) return res.status(400).json({ error: 'Número de WhatsApp inválido.' });

      // Verifica o estado do bot antes de consultar a conta, mantendo a mesma resposta
      // para números existentes e inexistentes quando o serviço não pode enviar mensagens.
      const { sock: botSock } = require('../../bot');
      if (!botSock) return res.status(503).json({ error: 'Serviço de mensagens indisponível. Tente novamente mais tarde.' });

      const { usuario, lidMap, variantesPn } = await encontrarUsuarioPorNumero(digitosBase);
      if (!usuario || (usuario.username && usuario.passwordHash)) {
        return res.status(202).json(OTP_RESPOSTA_GENERICA);
      }

      const agora = new Date();
      const otpAtual = await OtpCadastro.findOne({
        idWhatsApp: usuario.idWhatsApp,
        finalidade: 'cadastro',
        usado: false,
        expiresAt: { $gt: agora },
      }).select('updatedAt').lean();
      if (otpAtual?.updatedAt && agora.getTime() - new Date(otpAtual.updatedAt).getTime() < 5 * 60 * 1000) {
        return res.status(202).json(OTP_RESPOSTA_GENERICA);
      }

      const codigo = String(crypto.randomInt(100000, 1000000));
      const codigoHash = hashOtpCode(codigo);
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
      const idsRelacionados = idsOtpRelacionados(usuario.idWhatsApp, variantesPn, lidMap);

      // Invalida todos os códigos antigos PN/LID e mantém apenas um OTP canônico por conta.
      await OtpCadastro.updateMany(
        { idWhatsApp: { $in: idsRelacionados }, usado: false },
        { $set: { usado: true } },
      );
      await OtpCadastro.findOneAndUpdate(
        { idWhatsApp: usuario.idWhatsApp },
        { $set: { codigo: codigoHash, finalidade: 'cadastro', expiresAt, usado: false, tentativas: 0 } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      );

      const pnDestino = normalizarJidComDominio(lidMap?.pn, 's.whatsapp.net');
      const jidDestino = (pnDestino || (String(usuario.idWhatsApp).endsWith('@s.whatsapp.net') ? normalizarJidUsuario(usuario.idWhatsApp) : `${digitosBase}@s.whatsapp.net`)).split(':')[0];
      try {
        await botSock.sendMessage(jidDestino, {
          text: `🔐 *Tico Bot — Verificação de Conta*\n\nSeu código é:\n\n*${codigo}*\n\n⏰ Válido por 10 minutos. Não compartilhe com ninguém.`,
        });
      } catch (sendError) {
        await OtpCadastro.updateOne(
          { idWhatsApp: usuario.idWhatsApp, codigo: codigoHash, usado: false },
          { $set: { usado: true } },
        );
        console.warn('[API] Não foi possível entregar OTP no privado:', sendError.message);
        return res.status(202).json(OTP_RESPOSTA_GENERICA);
      }

      return res.status(202).json(OTP_RESPOSTA_GENERICA);
    } catch (err) {
      console.error('[API] POST /auth/otp/enviar:', err);
      return res.status(500).json({ error: 'Não foi possível processar a solicitação de código.' });
    }
  });

  // POST /api/auth/cadastrar
  const legal = require('../../config/tico-legal');
  legal.registerLegalRoutes(router,{Usuario,auth,release:legalRelease});

  router.post('/auth/cadastrar', rateLimitCadastro, async (req, res) => {
    let otpCadastroClaimId = null;
    try {
      const validation = authInput.validateSignupPayload(req.body, parseNumeroWhatsApp, OTP_ERRO_GENERICO);
      if (!validation.ok) return res.status(400).json({ error: validation.error });
      const legalResult = legal.validateAcceptance(req.body?.legalAcceptance, 'registration', legalRelease);
      if (!legalResult.ok) return res.status(legalResult.status).json({ error: legalResult.error, code: legalResult.code });

      const {
        phoneDigits: digitosBase,
        username: usernameLimpo,
        password: passwordLimpa,
        email: emailLimpo,
        displayName: nomeExibicao,
        code: codigoLimpo,
      } = validation.value;

      const { usuario, lidMap, variantesPn } = await encontrarUsuarioPorNumero(digitosBase);
      if (!usuario) return res.status(400).json({ error: OTP_ERRO_GENERICO });

      // O OTP só é verificado/consumido depois de validar os campos de entrada; nunca
      // se consulta disponibilidade de conta, username ou email sem prova de posse do WhatsApp.
      const otpCadastro = await consumeOtp(OtpCadastro, usuario.idWhatsApp, codigoLimpo, 'cadastro');
      if (!otpCadastro) return res.status(400).json({ error: OTP_ERRO_GENERICO });
      otpCadastroClaimId = otpCadastro._id;

      if (usuario.username && usuario.passwordHash) {
        await liberarOtpAposFalha(otpCadastroClaimId);
        otpCadastroClaimId = null;
        return res.status(409).json({ error: 'Este perfil já possui uma conta. Entre pela tela de login.' });
      }

      const usernameEmUso = await Usuario.exists({ username: usernameLimpo });
      if (usernameEmUso) {
        await liberarOtpAposFalha(otpCadastroClaimId);
        otpCadastroClaimId = null;
        return res.status(409).json({ error: 'Este nome de usuário já está em uso.' });
      }
      const emailEmUso = await Usuario.exists({ email: emailLimpo });
      if (emailEmUso) {
        await liberarOtpAposFalha(otpCadastroClaimId);
        otpCadastroClaimId = null;
        return res.status(409).json({ error: 'Este email já está sendo usado por outra conta.' });
      }

      const passwordHash = await bcrypt.hash(passwordLimpa, 12);
      const emailInicialAdmin = String(process.env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
      const telefoneInicialAdmin = String(process.env.ADMIN_BOOTSTRAP_PHONE || '').replace(/\D/g, '');
      const telefoneInformado = String(digitosBase).replace(/\D/g, '');
      const roleInicial = emailLimpo === emailInicialAdmin
        && telefoneInicialAdmin
        && telefoneInformado === telefoneInicialAdmin
        ? 'admin'
        : 'user';
      const atualizada = await Usuario.findOneAndUpdate(
        {
          idWhatsApp: usuario.idWhatsApp,
          $and: [
            { $or: [{ username: { $exists: false } }, { username: null }] },
            { $or: [{ passwordHash: { $exists: false } }, { passwordHash: null }] },
          ],
        },
        { $set: {
          username: usernameLimpo,
          passwordHash,
          telefone: digitosBase,
          email: emailLimpo,
          displayName: nomeExibicao || usuario.displayName || usuario.nome || null,
          role: roleInicial,
        }, ...(legalResult.receipt ? { $push: { legalAcceptances: legalResult.receipt } } : {}) },
        { returnDocument: 'after', runValidators: true },
      ).select('idWhatsApp').lean();

      if (!atualizada) {
        await liberarOtpAposFalha(otpCadastroClaimId);
        otpCadastroClaimId = null;
        return res.status(409).json({ error: 'Não foi possível concluir o cadastro. Tente entrar ou solicite um novo código.' });
      }

      otpCadastroClaimId = null;
      return res.json({ ok: true, message: 'Conta criada com sucesso! Faça login para acessar o painel.' });
    } catch (err) {
      if (otpCadastroClaimId) await liberarOtpAposFalha(otpCadastroClaimId);
      if (err?.code === 11000) {
        const campo = Object.keys(err.keyPattern || {})[0];
        const mensagem = campo === 'email' ? 'Este email já está sendo usado por outra conta.' : 'Este nome de usuário já está em uso.';
        return res.status(409).json({ error: mensagem });
      }
      console.error('[API] POST /auth/cadastrar:', err);
      return res.status(500).json({ error: 'Erro interno ao criar conta.' });
    }
  });
  router.post('/auth/login', rateLimitLogin, rateLimitLoginIdentificador, async (req, res) => {
    try {
      const validation = authInput.validateLoginPayload(req.body);
      if (!validation.ok) return res.status(400).json({ error: validation.error });

      const {
        identifier: identificador,
        password,
        digits: digitos,
        looksLikePhone: pareceTelefone,
      } = validation.value;
      const candidatos = [{ username: identificador }, { email: identificador }];
      if (pareceTelefone) {
        const variantes = gerarVariantesNumero(digitos);
        const variantesPn = variantes.map(numero => `${numero}@s.whatsapp.net`);
        candidatos.push({ telefone: { $in: variantes } }, { idWhatsApp: { $in: variantesPn } });
        const mapasIdentidade = await resolveIdentityMappings(variantesPn);
        for (const { lid } of mapasIdentidade) candidatos.push({ idWhatsApp: lid });
      }

      const usuario = await Usuario.findOne({ $or: candidatos }).lean();
      const hash = usuario?.passwordHash || DUMMY_PASSWORD_HASH;
      const senhaCorreta = await bcrypt.compare(password, hash);
      if (!usuario || !usuario.passwordHash || !senhaCorreta) {
        return res.status(401).json({ error: 'Email, telefone, nome de usuário ou senha incorretos.' });
      }

      const tokenVersion = Number(usuario.tokenVersion || 0);
      const sessionJwt = jwt.sign(
        { idWhatsApp: usuario.idWhatsApp, telefone: usuario.telefone, tokenVersion },
        getJwtSecret(),
        { expiresIn: '24h' },
      );
      const response = { jwt: sessionJwt };
      if (usuario.role === 'admin') {
        response.adminToken = jwt.sign(
          { idWhatsApp: usuario.idWhatsApp, tokenVersion, tokenType: 'admin-session', role: 'admin', sessionId: crypto.randomUUID() },
          getJwtSecret(),
          { expiresIn: '1h' },
        );
      }
      return res.json(response);
    } catch (err) {
      console.error('[API] POST /auth/login:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // POST /api/auth/recuperar — valida o OTP canônico e o consome uma única vez.
  router.post('/auth/recuperar', rateLimitRecuperacao, async (req, res) => {
    let otpClaimId = null;
    try {
      const validation = authInput.validateRecoveryPayload(req.body, parseNumeroWhatsApp, OTP_ERRO_GENERICO);
      if (!validation.ok) return res.status(400).json({ error: validation.error });

      const {
        phoneDigits: digitosBase,
        code: codigoLimpo,
        password: novaSenha,
      } = validation.value;

      const { usuario } = await encontrarUsuarioPorNumero(digitosBase);
      if (!usuario) return res.status(400).json({ error: OTP_ERRO_GENERICO });

      const otpValido = await consumeOtp(OtpCadastro, usuario.idWhatsApp, codigoLimpo, 'recuperacao');
      if (!otpValido) return res.status(400).json({ error: OTP_ERRO_GENERICO });
      otpClaimId = otpValido._id;

      const passwordHash = await bcrypt.hash(novaSenha, 12);
      const atualizado = await Usuario.findOneAndUpdate(
        { idWhatsApp: usuario.idWhatsApp },
        { $set: { passwordHash, telefone: usuario.telefone || digitosBase }, $inc: { tokenVersion: 1 } },
        { returnDocument: 'after', runValidators: true },
      ).select('idWhatsApp').lean();
      if (!atualizado) throw new Error('Usuário desapareceu durante redefinição de senha.');

      otpClaimId = null;
      return res.json({ ok: true, message: 'Senha redefinida com sucesso! Faça login com a nova senha.' });
    } catch (err) {
      if (otpClaimId) await liberarOtpAposFalha(otpClaimId);
      console.error('[API] POST /auth/recuperar:', err);
      return res.status(500).json({ error: 'Erro interno ao redefinir senha.' });
    }
  });

  // POST /api/auth/resetsenha
  // Reseta a senha do usuário — ele precisa estar autenticado via JWT.
  // Body: { senhaAtual, novaSenha }
  // ─────────────────────────────────────────────────────────────────────────────
  router.post('/auth/resetsenha', auth, rateLimitResetPassword, async (req, res) => {
    if (req.user.tokenType === 'profile') return res.status(403).json({ error: 'Entre com usuário/email e senha para alterar sua senha.' });
    try {
      const { senhaAtual, novaSenha } = req.body || {};
      const idWhatsApp = req.user.idWhatsApp;

      if (typeof senhaAtual !== 'string' || !senhaAtual || typeof novaSenha !== 'string')
        return res.status(400).json({ error: 'senhaAtual e novaSenha são obrigatórios.' });
      const passwordValidation = authInput.validatePassword(novaSenha);
      if (!passwordValidation.ok) {
        return res.status(400).json({ error: 'A nova senha deve ter pelo menos 10 caracteres e no máximo 72 bytes em UTF-8.' });
      }

      const usuario = await Usuario.findOne({ idWhatsApp }).lean();
      if (!usuario || !usuario.passwordHash)
        return res.status(404).json({ error: 'Conta não encontrada.' });

      const senhaCorreta = await bcrypt.compare(senhaAtual, usuario.passwordHash);
      if (!senhaCorreta)
        return res.status(401).json({ error: 'Senha atual incorreta.' });

      const novoHash = await bcrypt.hash(novaSenha, 12);
      await Usuario.findOneAndUpdate({ idWhatsApp }, { $set: { passwordHash: novoHash }, $inc: { tokenVersion: 1 } });

      return res.json({ ok: true, message: 'Senha alterada com sucesso!' });

    } catch (err) {
      console.error('[API] POST /auth/resetsenha:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
