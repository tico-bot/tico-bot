'use strict';
const { FIELDS, privacySummary } = require('../../services/tico-security/privacy-summary');

module.exports = function registrarContas(router, {
  Usuario,
  extrairNumero,
  resolvePhoneAndJid,
  nomeExibicaoSeguro,
  telefoneExibicaoSeguro,
  resolverIdentidadesUsuario,
  auth,
  adminAuth,
  contasAuth,
  OtpCadastro,
  withdrawGallery,
}) {
  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/user/telefone/:idWhatsApp
  // Resolve @lid para telefone real pela camada central de identidade.
  // Rota pública — não expõe dados sensíveis além do número formatado.
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/user/telefone/:idWhatsApp', auth, async (req, res) => {
    try {
      const idRaw = decodeURIComponent(req.params.idWhatsApp || '').trim().toLowerCase();
      const idProprio = String(req.user.idWhatsApp || '').trim().toLowerCase();
      if (!idProprio || idRaw !== idProprio) {
        return res.status(403).json({ error: 'Por privacidade, só é possível consultar o seu próprio número.' });
      }

      // Somente após a verificação de propriedade, resolve o número do próprio usuário.
      if (!idRaw.endsWith('@lid')) {
        const numero = idRaw.replace('@s.whatsapp.net', '').replace(/\D/g, '');
        return res.json({ telefone: numero || null });
      }

      // Consulta apenas o vínculo validado pelo módulo central.
      const identidade = await resolvePhoneAndJid(idRaw);
      const numero = identidade.pnJid ? extrairNumero(identidade.pnJid) : '';
      return res.json({ telefone: numero || null });

    } catch (err) {
      console.error('[API] GET /user/telefone/:idWhatsApp:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/admin/contas
  // Lista todos os usuários com conta cadastrada (username + email + telefone).
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/admin/contas', adminAuth, contasAuth, async (req, res) => {
    try {
      const contas = await Usuario.find({
        username: { $exists: true, $ne: null },
      })
        .select('idWhatsApp nome displayName telefone username email createdAt')
        .sort({ createdAt: -1 })
        .lean();

      const contasExibicao = contas.map(conta => ({
        ...conta,
        nome: nomeExibicaoSeguro(conta, conta.idWhatsApp),
        telefone: telefoneExibicaoSeguro(conta, conta.idWhatsApp),
      }));
      return res.json({ contas: contasExibicao });
    } catch (err) {
      console.error('[API] GET /admin/contas:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // DELETE /api/auth/conta
  // Apaga os dados de conta do usuário (mantém dados do jogo).
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/user/privacy/summary', auth, async (req, res) => {
    res.set('Cache-Control', 'no-store, private');
    if (req.user.tokenType !== undefined) return res.status(403).json({ error: 'Entre com uma sessão comum para consultar seus dados.' });
    try {
      const account = await Usuario.findOne({ idWhatsApp: req.user.idWhatsApp }).select(FIELDS).lean();
      if (!account) return res.status(404).json({ error: 'Conta não encontrada.' });
      return res.json(privacySummary(account));
    } catch { return res.status(503).json({ error: 'Não foi possível consultar seus dados. Tente novamente.' }); }
  });

  router.delete('/auth/conta', auth, async (req, res) => {
    res.set('Cache-Control', 'no-store, private');
    if (req.user.tokenType !== undefined) return res.status(403).json({ error: 'Entre com usuário/email e senha para apagar a conta.' });
    try {
      const idWhatsApp = req.user.idWhatsApp;
      // A retirada de acesso web não apaga dados de jogo, mas impede exposição pública do acervo.
      await withdrawGallery?.(idWhatsApp);

      await Usuario.findOneAndUpdate(
        { idWhatsApp },
        { $unset: { username: '', passwordHash: '', email: '' }, $inc: { tokenVersion: 1 } }
      );

      const idsOtp = await resolverIdentidadesUsuario(idWhatsApp);
      await OtpCadastro.deleteMany({ idWhatsApp: { $in: idsOtp } });

      return res.json({ ok: true, scope: 'web-credentials', dataDeletion: false });
    } catch (err) {
      console.error('[API] DELETE /auth/conta:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });
};
