'use strict';

const rateLimit = require('express-rate-limit');
const support = require('../../services/tico-support');
const { ADMIN_JID } = require('../../handlers/financeiro/cobranca/config');
const { normalizarJidUsuario } = require('../../utils/identity');

module.exports = function registerSupport(router, { auth, accountAuth, adminAuth, adminDirectory }) {
  // A conta web do proprietário pode ser diferente do destinatário financeiro.
  // Sem configuração explícita, permanece a autorização legada por identidade verificada.
  const configuredOwner = String(process.env.TICO_SUPPORT_OWNER_JID || '').trim();
  const ownerJid = /^\d+@(?:lid|s\.whatsapp\.net)$/.test(configuredOwner)
    ? normalizarJidUsuario(configuredOwner) : null;
  const limit = rateLimit({ windowMs: 60000, max: 90, keyGenerator: req => req.admin?.idWhatsApp || req.user.idWhatsApp,
    message: { error: 'Muitas consultas. Tente novamente em um minuto.' } });
  function handle(admin, operation) {
    return async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        if (!admin && req.user.tokenType) return res.status(403).json({ error: 'Use uma sessão comum.' });
        const person = await support.identity((admin ? req.admin : req.user).idWhatsApp);
        if (admin) {
          if (configuredOwner && !ownerJid) return res.status(503).json({ error: 'Proprietário do suporte não configurado corretamente.' });
          const authorized = configuredOwner
            ? normalizarJidUsuario(req.admin.idWhatsApp) === ownerJid
            : person.aliases.includes(ADMIN_JID);
          if (!authorized) return res.status(403).json({ error: 'Acesso exclusivo do proprietário.' });
        }
        const result = await operation(person, req);
        res.json(result);
      } catch (error) {
        res.status(error.supportStatus || 503).json({ error: error.supportStatus ? error.message : 'Suporte indisponível. Tente novamente.' });
      }
    };
  }

  const customer = [auth, accountAuth, limit];
  router.get('/support/groups', ...customer, handle(false, async person =>
    (await support.relatedGroups(person)).map(group => ({ id: group.groupId, name: group.groupName || group.groupId }))));
  router.post('/support', ...customer, handle(false, async (person, req) => {
    const result = await support.open(person, req.body || {});
    return { ticket: support.view(result.ticket), repeated: result.repeated };
  }));
  for (const admin of [false, true]) {
    const path = admin ? '/admin/support' : '/support';
    const guards = admin ? [adminAuth, limit] : customer;
    router.get(path, ...guards, handle(admin, (person, req) => support.list(person, req.query, admin && adminDirectory)));
    router.get(path + '/:id', ...guards, handle(admin, async (person, req) =>
      support.view(await support.detail(person, req.params.id, admin), admin)));
    router.post(path + '/:id', ...guards, handle(admin, async (person, req) =>
      support.view(await support.change(person, req.params.id, req.body || {}, admin, undefined, { allowPrivacyAdmin: admin }), admin)));
  }
};
