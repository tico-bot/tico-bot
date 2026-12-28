'use strict';

module.exports = function registrarPreferencias(router, { Usuario, resolveIdentityAliases, authInput, auth }) {
  // PATCH /api/user/privacy — controls whether the account phone is public in rankings.
  router.patch('/user/privacy', auth, async (req, res) => {
    try {
      const valor = req.body?.mostrarTelefonePublico;
      if (typeof valor !== 'boolean') {
        return res.status(400).json({ error: 'mostrarTelefonePublico deve ser true ou false.' });
      }
      const idProprio = String(req.user.idWhatsApp || '').trim().toLowerCase();
      const atualizado = await Usuario.findOneAndUpdate(
        { idWhatsApp: idProprio },
        { $set: { mostrarTelefonePublico: valor } },
        { returnDocument: 'after', runValidators: true },
      ).select('mostrarTelefonePublico').lean();
      if (!atualizado) return res.status(404).json({ error: 'Usuário não encontrado.' });

      // PN and LID may have legacy duplicate User documents. Synchronise the preference
      // to both identities so a hidden phone never leaks through the other ranking entry.
      const aliases = await resolveIdentityAliases([idProprio]);
      const outrosAliases = aliases.filter(alias => alias !== idProprio);
      if (outrosAliases.length) {
        await Usuario.updateMany(
          { idWhatsApp: { $in: [idProprio, ...outrosAliases] } },
          { $set: { mostrarTelefonePublico: valor } },
        );
      }
      return res.json({ mostrarTelefonePublico: atualizado.mostrarTelefonePublico !== false });
    } catch (err) {
      console.error('[API] PATCH /user/privacy:', err);
      return res.status(500).json({ error: 'Não foi possível salvar a preferência de privacidade.' });
    }
  });

  // PATCH /api/user/display-name
  router.patch('/user/display-name', auth, async (req, res) => {
    try {
      const valor = req.body?.displayName;
      if (typeof valor !== 'string') {
        return res.status(400).json({ error: 'Informe um nome de exibição válido.' });
      }

      const displayName = valor.trim();
      if (!displayName || displayName.length > 40 || /[\r\n\u0000-\u001f\u007f]/.test(displayName)) {
        return res.status(400).json({ error: 'O nome deve ter de 1 a 40 caracteres em uma única linha.' });
      }

      const atualizado = await Usuario.findOneAndUpdate(
        { idWhatsApp: req.user.idWhatsApp },
        { $set: { displayName } },
        { returnDocument: 'after', runValidators: true }
      ).select('displayName').lean();

      if (!atualizado) {
        return res.status(404).json({ error: 'Usuário não encontrado.' });
      }

      return res.json({ displayName: atualizado.displayName });
    } catch (err) {
      console.error('[API] PATCH /user/display-name:', err);
      return res.status(500).json({ error: 'Não foi possível atualizar o nome de exibição.' });
    }
  });

  // PATCH /api/user/username - changes the login identifier; MongoDB enforces uniqueness.
  router.patch('/user/username', auth, async (req, res) => {
    const validacao = authInput.validateUsername(req.body?.username);
    if (!validacao.ok) return res.status(400).json({ error: validacao.error });

    try {
      const idWhatsApp = String(req.user.idWhatsApp || '').trim().toLowerCase();
      const atualizado = await Usuario.findOneAndUpdate(
        { idWhatsApp },
        { $set: { username: validacao.value } },
        { returnDocument: 'after', runValidators: true },
      ).select('username').lean();

      if (!atualizado) return res.status(404).json({ error: 'Usuario nao encontrado.' });
      return res.json({ username: atualizado.username });
    } catch (err) {
      const conflitoUsername = err?.code === 11000
        && (err?.keyPattern?.username || err?.keyValue?.username || /username/i.test(err?.message || ''));
      if (conflitoUsername) {
        return res.status(409).json({ error: 'Este nome de usu\u00E1rio j\u00E1 est\u00E1 em uso. Escolha outro.' });
      }
      console.error('[API] PATCH /user/username:', err);
      return res.status(500).json({ error: 'Nao foi possivel atualizar seu nome de usuario.' });
    }
  });
  // PATCH /api/user/bio — atualiza a apresentação do próprio usuário.
  router.patch('/user/bio', auth, async (req, res) => {
    try {
      if (typeof req.body?.bio !== 'string') {
        return res.status(400).json({ error: 'Informe uma apresentação válida.' });
      }

      const bio = req.body.bio
        .normalize('NFC')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (bio.length > 150) {
        return res.status(400).json({ error: 'A apresentação deve ter no máximo 150 caracteres.' });
      }

      const atualizado = await Usuario.findOneAndUpdate(
        { idWhatsApp: req.user.idWhatsApp },
        { $set: { bio: bio || null } },
        { returnDocument: 'after', runValidators: true },
      ).select('bio updatedAt').lean();

      if (!atualizado) {
        return res.status(404).json({ error: 'Usuário não encontrado.' });
      }

      return res.json({ bio: atualizado.bio || '', atualizadoEm: atualizado.updatedAt || null });
    } catch (err) {
      console.error('[API] PATCH /user/bio:', err);
      return res.status(500).json({ error: 'Não foi possível salvar a apresentação.' });
    }
  });
};
