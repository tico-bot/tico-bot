'use strict';
const GroupAfk = require('../models/groups/GroupAfk');
const { normalizarJidUsuario, resolveMessageIdentity, resolveIdentityMappings } = require('../utils/identity');
const { formatarDuracao } = require('../utils/tempo');
const { validGroupId } = require('./tico-group-panel-access');
const { formatarCartaoTicoOrnamentado } = require('./tico-messages/formatting');
const { createAsyncTtlCache } = require('./tico-cache');
const { APPEND_COMMAND_MAX_AGE_SECONDS } = require('./tico-messages/upsert-policy');

const DAY = 86400000, COOLDOWN = 120000, WINDOW = APPEND_COMMAND_MAX_AGE_SECONDS * 1000;
function targets(content) {
  const ids = new Set();
  for (const value of Object.values(content || {})) {
    const info = value?.contextInfo;
    if (!info) continue;
    if (Array.isArray(info.mentionedJid)) {
      for (const jid of info.mentionedJid.slice(0, 20)) ids.add(normalizarJidUsuario(jid));
    }
    if (info.stanzaId && info.participant) ids.add(normalizarJidUsuario(info.participant));
  }
  ids.delete(null);
  return [...ids].slice(0, 20);
}

function createAfk({ Model = GroupAfk, now = Date.now, identity = resolveMessageIdentity,
  mappings = resolveIdentityMappings } = {}) {
  const active = createAsyncTtlCache({ ttlMs: 30000, now });
  async function change(group, aliases, owner, event, stamp, reason, automatic) {
    const time = now();
    const previous = await Model.findOne({ group, owner: { $in: aliases } }).sort({ lastChange: -1 }).lean();
    if (previous?.recent?.includes(event) || previous?.lastChange > stamp) return null;
    const present = previous?.started && +previous.expires > time;
    if (automatic && !present) return null;
    const ending = reason === null;
    // Depois do retorno, retenha apenas dados de deduplicação por uma janela curta.
    const fields = { owner, lastChange: stamp, expires: new Date(time + (ending ? WINDOW + 60000 : DAY)) };
    if (!ending) Object.assign(fields, { started: new Date(stamp), reason });
    // Uma criação concorrente perde no índice único. Uma atualização exige a versão lida.
    const filter = { group, owner: previous?.owner || owner };
    if (previous) Object.assign(filter, { _id: previous._id, lastChange: previous.lastChange, recent: previous.recent });
    const update = { $set: fields, $push: { recent: { $each: [event], $slice: -16 } },
      $unset: ending ? { started: 1, reason: 1, notified: 1, lastNotice: 1 } : {} };
    try {
      if (previous) {
        const result = await Model.updateOne(filter, update);
        if (!result.matchedCount) return null;
      } else {
        await Model.create({ group, ...fields, recent: [event] });
      }
    } catch (error) {
      if (error.code === 11000) return null;
      throw error;
    }
    active.invalidate(group);
    return ending ? (present ? 'ended' : 'inactive') : 'started';
  }

  async function process({ sock, msg, content, upsertType, args, prefix = '!' }) {
    const { remoteJid: group, participant, fromMe, id } = msg.key || {};
    const sender = normalizarJidUsuario(participant);
    const stamp = Number(msg.messageTimestamp?.toNumber?.() ?? msg.messageTimestamp) * 1000;
    const time = now();
    if (fromMe || !validGroupId(group) || !sender || upsertType !== 'notify' ||
        typeof id !== 'string' || !id.trim() || id.length > 128 || !Number.isFinite(stamp) ||
        stamp < time - WINDOW || stamp > time + 60000) return;
    const reply = (title, lines, mentions = []) => sock.sendMessage(group, {
      text: formatarCartaoTicoOrnamentado(title, lines), mentions,
    }, { quoted: msg });
    if (args !== undefined) {
      const reason = args.trim();
      if (Array.from(reason).length > 120 || /[\p{Cc}\p{Cf}@]|https?:\/\/|www\.|chat\.whatsapp\.com/iu.test(reason)) {
        return reply('💤 AUSÊNCIA', ['Use até 120 caracteres, sem links, menções ou quebras de linha.']);
      }
      const person = await identity(msg, { strict: true });
      if (!person?.canonicalUserId || person.identityUnavailable) return reply('💤 AUSÊNCIA', ['Não consegui confirmar sua identidade. Tente novamente.']);
      const pair = person.verifiedIdentityMappings?.[0];
      const result = await change(group, pair ? [pair.pn, pair.lid] : [sender], pair?.pn || sender,
        id, stamp, /^voltar$/iu.test(reason) ? null : reason, false);
      if (!result) return;
      return reply('💤 AUSÊNCIA', result === 'started'
        ? ['Ausência ativada neste grupo por até 24 horas.', ...(reason ? ['Motivo: ' + reason] : []),
          'Para voltar, converse ou use ' + prefix + 'afk voltar.']
        : [result === 'ended' ? 'Você voltou. Ausência encerrada neste grupo.' : 'Você não está ausente neste grupo.']);
    }
    if (active.size >= 2000) active.clear();
    const enabled = await active.getOrLoad(group, async () => Boolean(await Model.exists({
      group, started: { $ne: null }, expires: { $gt: new Date(time) },
    })));
    if (!enabled) return;

    const mentioned = targets(content);
    const ids = [sender, ...mentioned];
    // Separar os domínios permite ao resolvedor verificar conflitos de LID também em lotes mistos.
    const links = (await Promise.all(['@lid','@s.whatsapp.net'].map(domain =>
      ids.some(id => id.endsWith(domain)) ? mappings(ids.filter(id => id.endsWith(domain)), { verifiedOnly: true, throwOnError: true }) : []
    ))).flat();
    function aliases(jid) {
      const pair = links.find(row => row.pn === jid || row.lid === jid);
      return pair ? [pair.pn, pair.lid] : [jid];
    }
    const self = aliases(sender);
    const seen = new Set(self);
    const others = mentioned.filter(jid => {
      if (seen.has(jid)) return false;
      aliases(jid).forEach(alias => seen.add(alias));
      return true;
    });
    const rows = await Model.find({ group, owner: { $in: ids.flatMap(aliases) },
      expires: { $gt: new Date(time) }, started: { $ne: null } }).select('owner').lean();
    if (rows.some(row => self.includes(row.owner))) await change(group, self, self[0], id, stamp, null, true);
    const lines = [], mentions = [];
    for (const jid of others) {
      const row = rows.find(item => aliases(jid).includes(item.owner));
      if (!row || lines.length >= 5) continue;
      const absence = await Model.findOneAndUpdate({
        _id: row._id, group, owner: row.owner, started: { $ne: null, $lte: new Date(stamp) },
        expires: { $gt: new Date(time) }, lastNotice: { $ne: id },
        $or: [{ notified: null }, { notified: { $lte: new Date(time - COOLDOWN) } }],
      }, { $set: { notified: new Date(time), lastNotice: id } }, { returnDocument: 'after' }).lean();
      if (!absence) continue;
      mentions.push(jid);
      lines.push('@' + jid.split('@')[0] + ' · há ' + (formatarDuracao(time - absence.started) || 'menos de 1s') +
        (absence.reason ? ' — ' + absence.reason : ''));
    }
    if (lines.length) return reply('💤 AUSENTES NO GRUPO', lines, mentions);
  }
  return process;
}

const processAfk = createAfk();
async function handleAfk(input) {
  if (GroupAfk.db.readyState !== 1 && input.args === undefined) return;
  try { await processAfk(input); }
  catch (error) {
    console.warn('[AFK]', error.name);
    if (input.args !== undefined) await input.sock.sendMessage(input.msg.key.remoteJid,
      { text: formatarCartaoTicoOrnamentado('💤 AUSÊNCIA', ['Não consegui confirmar a alteração. Tente novamente.']) },
      { quoted: input.msg }).catch(() => {});
  }
}
module.exports = { createAfk, handleAfk };
