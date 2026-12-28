'use strict';

module.exports = function registrarNotas(router, {
  Usuario,
  Follow,
  UserBlock,
  Notification,
  Note,
  NoteReply,
  NoteLike,
  nomeExibicaoSeguro,
  auth,
  accountAuth,
}) {
  // GET /api/user/notes/feed — active Notes from accounts followed by the signed-in user.
  router.get('/user/notes/feed', auth, accountAuth, async (req, res) => {
    try {
      const viewerId = req.user.idWhatsApp;
      const now = new Date();
      const following = await Follow.find({ followerId: viewerId, status: 'accepted' })
        .select('followingId').limit(150).lean();
      const followingIds = [...new Set(following.map(row => row.followingId).filter(Boolean))];
      const candidateIds = [viewerId, ...followingIds];
      const [followedRows, mentionedRows] = await Promise.all([
        Note.find({ ownerId: { $in: candidateIds }, expiresAt: { $gt: now } })
          .sort({ createdAt: -1 }).limit(100).lean(),
        Note.find({ mentionedUserIds: viewerId, expiresAt: { $gt: now } })
          .sort({ createdAt: -1 }).limit(100).lean(),
      ]);
      const rowsById = new Map();
      for (const note of [...followedRows, ...mentionedRows]) rowsById.set(String(note._id), note);
      const rows = [...rowsById.values()];

      const visible = [];
      for (const note of rows) {
        const isMine = note.ownerId === viewerId;
        const isMentioned = Array.isArray(note.mentionedUserIds)
          && note.mentionedUserIds.includes(viewerId);
        if (!isMine && !followingIds.includes(note.ownerId) && !isMentioned) continue;
        if (!isMine) {
          const [blockedByViewer, blockedByOwner] = await Promise.all([
            UserBlock.findOne({ blockerId: viewerId, blockedId: note.ownerId }).select('_id').lean(),
            UserBlock.findOne({ blockerId: note.ownerId, blockedId: viewerId }).select('_id').lean(),
          ]);
          if (blockedByViewer || blockedByOwner) continue;
        }
        visible.push(note);
      }

      const ownerIds = [...new Set(visible.map(note => note.ownerId))];
      const mentionedIds = [...new Set(visible.flatMap(note => Array.isArray(note.mentionedUserIds) ? note.mentionedUserIds : []))];
      // A conta autenticada também precisa ser enviada para o cartão "Sua nota",
      // mesmo antes de publicar a primeira Nota.
      const peopleIds = [...new Set([viewerId, ...ownerIds, ...mentionedIds])];
      const people = peopleIds.length
        ? await Usuario.find({ idWhatsApp: { $in: peopleIds } })
          .select('idWhatsApp uid username displayName nome updatedAt').lean()
        : [];
      const peopleById = new Map(people.map(person => [person.idWhatsApp, person]));
      const noteIds = visible.map(note => String(note._id));
      const likesRows = noteIds.length
        ? await NoteLike.find({ noteId: { $in: noteIds }, expiresAt: { $gt: now } }).sort({ createdAt: 1 }).lean()
        : [];
      const likerIds = [...new Set(likesRows.map(like => like.userId).filter(Boolean))];
      const likers = likerIds.length
        ? await Usuario.find({ idWhatsApp: { $in: likerIds } }).select('idWhatsApp uid username displayName nome').lean()
        : [];
      const likersById = new Map(likers.map(person => [person.idWhatsApp, person]));
      const likesByNote = new Map();
      for (const like of likesRows) {
        if (!likesByNote.has(like.noteId)) likesByNote.set(like.noteId, []);
        const person = likersById.get(like.userId);
        if (person) likesByNote.get(like.noteId).push({
          username: person.username || null,
          profileId: person.uid || null,
          name: nomeExibicaoSeguro(person, person.idWhatsApp),
        });
      }
      const notes = visible.map(note => {
        const owner = peopleById.get(note.ownerId);
        return {
          id: String(note._id),
          text: note.text,
          visibility: 'followers',
          mentioned: (Array.isArray(note.mentionedUserIds) ? note.mentionedUserIds : [])
            .map(id => peopleById.get(id))
            .filter(person => person?.uid && person?.username)
            .map(person => ({ profileId: person.uid, username: person.username, name: nomeExibicaoSeguro(person, person.idWhatsApp) })),
          createdAt: note.createdAt || null,
          expiresAt: note.expiresAt,
          isMine: note.ownerId === viewerId,
          username: owner?.username || null,
          profileId: owner?.uid || null,
          avatarVersion: owner?.updatedAt ? new Date(owner.updatedAt).getTime() : null,
          name: owner ? nomeExibicaoSeguro(owner, owner.idWhatsApp) : 'Participante',
          likes: likesByNote.get(String(note._id)) || [],
          likesCount: (likesByNote.get(String(note._id)) || []).length,
          likedByMe: (likesRows.some(like => like.noteId === String(note._id) && like.userId === viewerId)),
        };
      }).sort((a, b) => Number(b.isMine) - Number(a.isMine) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      const viewer = peopleById.get(viewerId);
      return res.json({
        notes,
        viewer: {
          profileId: viewer?.uid || null,
          avatarVersion: viewer?.updatedAt ? new Date(viewer.updatedAt).getTime() : null,
        },
      });
    } catch (err) {
      console.error('[API] GET /user/notes/feed:', err);
      return res.status(500).json({ error: 'Não foi possível carregar as Notas.' });
    }
  });

  // POST /api/user/notes — create or replace the authenticated account's 24-hour Note.
  router.post('/user/notes', auth, accountAuth, async (req, res) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      const requestedMentions = req.body?.mentions === undefined ? [] : req.body.mentions;
      if (!text || Array.from(text).length > 60 || /[\r\n\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
        return res.status(400).json({ error: 'A Nota deve ter de 1 a 60 caracteres em uma única linha.' });
      }
      if (!Array.isArray(requestedMentions) || requestedMentions.length > 5
          || requestedMentions.some(id => typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id))) {
        return res.status(400).json({ error: 'Marque até cinco perfis válidos na Nota.' });
      }

      const ownerId = req.user.idWhatsApp;
      const profileIds = [...new Set(requestedMentions.map(id => id.toLowerCase()))];
      const mentionedPeople = await Promise.all(profileIds.map(profileId => Usuario.findOne({ uid: profileId })
        .select('idWhatsApp uid username displayName nome').lean()));
      if (mentionedPeople.some(person => !person?.idWhatsApp || !person?.uid || !person?.username)) {
        return res.status(400).json({ error: 'Um dos perfis marcados não está mais disponível.' });
      }
      const mentionsMissingFromText = mentionedPeople.some(person => (
        !new RegExp('(^|\\s)@' + person.username + '(?=$|[\\s.,!?;:])', 'i').test(text)
      ));
      if (mentionsMissingFromText) {
        return res.status(400).json({ error: 'Inclua o @nome de usuário de cada perfil marcado no texto da Nota.' });
      }
      if (mentionedPeople.some(person => person.idWhatsApp === ownerId)) {
        return res.status(400).json({ error: 'Você não precisa marcar seu próprio perfil na Nota.' });
      }
      const blockedPairs = await Promise.all(mentionedPeople.map(person => Promise.all([
        UserBlock.findOne({ blockerId: ownerId, blockedId: person.idWhatsApp }).select('_id').lean(),
        UserBlock.findOne({ blockerId: person.idWhatsApp, blockedId: ownerId }).select('_id').lean(),
      ])));
      if (blockedPairs.some(([byOwner, byMentioned]) => byOwner || byMentioned)) {
        return res.status(403).json({ error: 'Remova marcações de perfis bloqueados para publicar a Nota.' });
      }

      const previous = await Note.findOne({ ownerId }).select('mentionedUserIds').lean();
      const previousMentions = new Set(previous?.mentionedUserIds || []);
      const mentionedUserIds = mentionedPeople.map(person => person.idWhatsApp);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const note = await Note.findOneAndUpdate(
        { ownerId },
        { $set: { text, visibility: 'followers', mentionedUserIds, expiresAt }, $setOnInsert: { ownerId } },
        { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
      );

      const newlyMentioned = mentionedPeople.filter(person => !previousMentions.has(person.idWhatsApp));
      await Promise.all(newlyMentioned.map(async person => {
        try {
          await Notification.create({
            recipientId: person.idWhatsApp,
            actorId: ownerId,
            type: 'note_mention',
            resourceId: String(note._id),
            dedupeKey: 'note_mention:' + String(note._id) + ':' + person.uid + ':' + new Date(note.updatedAt || Date.now()).getTime(),
          });
        } catch (error) {
          if (error?.code !== 11000) console.error('[API] Falha ao notificar marcação em Nota:', error?.message || error);
        }
      }));

      return res.status(201).json({
        note: { id: String(note._id), text: note.text, visibility: 'followers', expiresAt: note.expiresAt },
        mentions: newlyMentioned.length,
      });
    } catch (err) {
      console.error('[API] POST /user/notes:', err);
      return res.status(500).json({ error: 'Não foi possível publicar sua Nota.' });
    }
  });

  // DELETE /api/user/notes/me — remove the Note owned by the authenticated account.
  router.delete('/user/notes/me', auth, accountAuth, async (req, res) => {
    try {
      await Note.deleteOne({ ownerId: req.user.idWhatsApp });
      return res.json({ status: 'deleted' });
    } catch (err) {
      console.error('[API] DELETE /user/notes/me:', err);
      return res.status(500).json({ error: 'Não foi possível apagar sua Nota.' });
    }
  });

  // POST /api/user/notes/:noteId/likes — toggle a like on a Note the account can see.
  router.post('/user/notes/:noteId/likes', auth, accountAuth, async (req, res) => {
    try {
      const noteId = String(req.params.noteId || '');
      if (!/^[a-f0-9]{24}$/i.test(noteId)) return res.status(400).json({ error: 'Nota inválida.' });
      const note = await Note.findOne({ _id: noteId, expiresAt: { $gt: new Date() } }).lean();
      if (!note) return res.status(404).json({ error: 'Esta Nota não está mais disponível.' });

      const userId = req.user.idWhatsApp;
      if (note.ownerId === userId) {
        return res.status(400).json({ error: 'Você não pode curtir sua própria Nota.' });
      }
      const [followsOwner, blockedByUser, blockedByOwner] = await Promise.all([
        Follow.findOne({ followerId: userId, followingId: note.ownerId, status: 'accepted' }).select('_id').lean(),
        UserBlock.findOne({ blockerId: userId, blockedId: note.ownerId }).select('_id').lean(),
        UserBlock.findOne({ blockerId: note.ownerId, blockedId: userId }).select('_id').lean(),
      ]);
      const isMentioned = Array.isArray(note.mentionedUserIds) && note.mentionedUserIds.includes(userId);
      if ((!followsOwner && !isMentioned) || blockedByUser || blockedByOwner) {
        return res.status(403).json({ error: 'Você não pode curtir esta Nota.' });
      }

      const filter = { noteId, userId };
      const existing = await NoteLike.findOne(filter).select('_id').lean();
      let liked;
      if (existing) {
        await NoteLike.deleteOne(filter);
        liked = false;
      } else {
        try {
          await NoteLike.create({
            noteId,
            noteOwnerId: note.ownerId,
            userId,
            expiresAt: note.expiresAt,
          });
          liked = true;
        } catch (error) {
          if (error?.code !== 11000) throw error;
          liked = true;
        }
      }
      const likesCount = await NoteLike.countDocuments({
        noteId,
        expiresAt: { $gt: new Date() },
      });
      return res.json({ liked, likesCount });
    } catch (err) {
      console.error('[API] POST /user/notes/:noteId/likes:', err);
      return res.status(500).json({ error: 'Não foi possível atualizar a curtida.' });
    }
  });

  // POST /api/user/notes/:noteId/replies — send a private reply to a visible, active Note.
  router.post('/user/notes/:noteId/replies', auth, accountAuth, async (req, res) => {
    try {
      const noteId = String(req.params.noteId || '');
      if (!/^[a-f0-9]{24}$/i.test(noteId)) return res.status(400).json({ error: 'Nota inválida.' });
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text || Array.from(text).length > 250 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
        return res.status(400).json({ error: 'A resposta deve ter de 1 a 250 caracteres.' });
      }
      const note = await Note.findOne({ _id: noteId, expiresAt: { $gt: new Date() } }).lean();
      if (!note) return res.status(404).json({ error: 'Esta Nota não está mais disponível.' });
      const senderId = req.user.idWhatsApp;
      if (note.ownerId === senderId) return res.status(400).json({ error: 'Você não pode responder à sua própria Nota.' });

      const [followsOwner, blockedBySender, blockedByOwner] = await Promise.all([
        Follow.findOne({ followerId: senderId, followingId: note.ownerId, status: 'accepted' }).select('_id').lean(),
        UserBlock.findOne({ blockerId: senderId, blockedId: note.ownerId }).select('_id').lean(),
        UserBlock.findOne({ blockerId: note.ownerId, blockedId: senderId }).select('_id').lean(),
      ]);
      const isMentioned = Array.isArray(note.mentionedUserIds) && note.mentionedUserIds.includes(senderId);
      if ((!followsOwner && !isMentioned) || blockedBySender || blockedByOwner) {
        return res.status(403).json({ error: 'Você não pode responder a esta Nota.' });
      }
      const reply = await NoteReply.create({
        noteId,
        noteOwnerId: note.ownerId,
        senderId,
        text,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });
      await Notification.create({ recipientId: note.ownerId, actorId: senderId, type: 'note_reply' });
      return res.status(201).json({ status: 'sent', replyId: String(reply._id) });
    } catch (err) {
      console.error('[API] POST /user/notes/:noteId/replies:', err);
      return res.status(500).json({ error: 'Não foi possível enviar sua resposta.' });
    }
  });

  // GET /api/user/notes/replies — private replies received by the signed-in account.
  router.get('/user/notes/replies', auth, accountAuth, async (req, res) => {
    try {
      const rows = await NoteReply.find({
        noteOwnerId: req.user.idWhatsApp,
        expiresAt: { $gt: new Date() },
      }).sort({ createdAt: -1 }).limit(50).lean();
      const senderIds = [...new Set(rows.map(row => row.senderId).filter(Boolean))];
      const people = senderIds.length
        ? await Usuario.find({ idWhatsApp: { $in: senderIds } }).select('idWhatsApp uid username displayName nome').lean()
        : [];
      const peopleById = new Map(people.map(person => [person.idWhatsApp, person]));
      const replies = rows.map(row => {
        const sender = peopleById.get(row.senderId);
        return {
          id: String(row._id),
          text: row.text,
          createdAt: row.createdAt || null,
          username: sender?.username || null,
          profileId: sender?.uid || null,
          name: sender ? nomeExibicaoSeguro(sender, sender.idWhatsApp) : 'Participante',
        };
      });
      return res.json({ replies, total: replies.length });
    } catch (err) {
      console.error('[API] GET /user/notes/replies:', err);
      return res.status(500).json({ error: 'Não foi possível carregar as respostas às suas Notas.' });
    }
  });
};
