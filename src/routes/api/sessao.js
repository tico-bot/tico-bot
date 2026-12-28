'use strict';
const { SITE_URLS } = require('../../config/tico-site');

module.exports = function registrarSessao(router, {
  crypto,
  jwt,
  AuthToken,
  Usuario,
  normalizarJidUsuario,
  extrairNumero,
  resolveIdentityMappings,
  getJwtSecret,
  parseNumeroWhatsApp,
  encontrarUsuarioPorNumero,
}) {
  // ══════════════════════════════════════════════════════════════════════════════
  // ROTAS PÚBLICAS
  // ══════════════════════════════════════════════════════════════════════════════

  // GET /api/q/:code — resolve um atalho temporário para o link de acesso do perfil.
  router.get('/q/:code', async (req, res) => {
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    });

    try {
      const code = String(req.params.code || '').trim();
      if (!/^[A-Za-z0-9_-]{12}$/.test(code)) {
        return res.status(410).json({ error: 'Este link é inválido ou expirou.' });
      }

      const shortCodeHash = crypto.createHash('sha256').update(code).digest('hex');
      const registro = await AuthToken.findOne({
        shortCodeHash,
        usado: false,
        expiresAt: { $gt: new Date() },
      }).select('token apiUrl').lean();

      if (!registro || typeof registro.token !== 'string' || typeof registro.apiUrl !== 'string') {
        return res.status(410).json({ error: 'Este link é inválido, expirou ou já foi utilizado.' });
      }

      let apiUrl;
      try {
        const parsedApi = new URL(registro.apiUrl);
        if (parsedApi.protocol !== 'https:' || parsedApi.username || parsedApi.password
            || parsedApi.search || parsedApi.hash
            || (parsedApi.pathname !== '/api' && parsedApi.pathname !== '/api/')) {
          throw new Error('API URL inválida');
        }
        apiUrl = parsedApi.origin + '/api';
      } catch {
        return res.status(410).json({ error: 'Este link não está mais disponível.' });
      }

      const destino = new URL(SITE_URLS.perfil);
      destino.searchParams.set('token', registro.token);
      destino.searchParams.set('api', apiUrl);
      return res.redirect(302, destino.toString());
    } catch (err) {
      console.error('[API] GET /q/:code:', err);
      return res.status(500).json({ error: 'Não foi possível abrir este link.' });
    }
  });

  // POST /api/auth/token
  router.post('/auth/token', async (req, res) => {
    try {
      const { token } = req.body;
      if (!token) return res.status(400).json({ error: 'Token não informado.' });

      const registro = await AuthToken.findOneAndUpdate(
        { token, usado: false, expiresAt: { $gt: new Date() } },
        { $set: { usado: true } },
        { returnDocument: 'before' }
      );

      if (!registro) {
        const existe = await AuthToken.findOne({ token });
        if (!existe)      return res.status(404).json({ error: 'Token inválido.' });
        if (existe.usado) return res.status(410).json({ error: 'Token já utilizado.' });
        return res.status(410).json({ error: 'Token expirado.' });
      }

      // O identificador da mensagem pode ser um LID, enquanto a conta social
      // (username/senha) foi criada no PN correspondente. Reutiliza a mesma
      // resolução PN/LID do cadastro para não abrir um documento legado.
      const idToken = normalizarJidUsuario(registro.idWhatsApp);
      let telefoneToken = parseNumeroWhatsApp(String(registro.telefone || ''))
        || (idToken?.endsWith('@s.whatsapp.net')
          ? parseNumeroWhatsApp(extrairNumero(idToken))
          : null);

      if (!telefoneToken && idToken?.endsWith('@lid')) {
        const mapeamentos = await resolveIdentityMappings([idToken]);
        const pnVinculado = mapeamentos.find(item => item.lid === idToken)?.pn;
        if (pnVinculado) telefoneToken = parseNumeroWhatsApp(extrairNumero(pnVinculado));
      }

      let usuarioToken = null;

      if (telefoneToken) {
        const identidade = await encontrarUsuarioPorNumero(telefoneToken);
        usuarioToken = identidade?.usuario || null;
      }

      // Compatibilidade com links antigos sem número PN resolvido: só usa o JID
      // exato guardado no link; nunca interpreta os dígitos de um LID como telefone.
      if (!usuarioToken) {
        if (idToken) {
          usuarioToken = await Usuario.findOne({ idWhatsApp: idToken })
            .select('idWhatsApp telefone tokenVersion username passwordHash').lean();
        }
      }

      if (!usuarioToken?.idWhatsApp) {
        return res.status(404).json({ error: 'Perfil não encontrado.' });
      }

      // Um /meupainel autenticado pelo WhatsApp deve abrir a conta social completa
      // quando o PN/LID resolvido já possui credenciais. Registros sem conta social
      // continuam recebendo o token restrito, que não libera recursos sociais.
      const sessionJwt = jwt.sign(
        {
          telefone: usuarioToken.telefone || telefoneToken || registro.telefone,
          idWhatsApp: usuarioToken.idWhatsApp,
          tokenType: 'profile',
          tokenVersion: Number(usuarioToken.tokenVersion || 0),
        },
        getJwtSecret(),
        { expiresIn: '2h' }
      );

      return res.json({ jwt: sessionJwt });
    } catch (err) {
      console.error('[API] POST /auth/token:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
