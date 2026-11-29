'use strict';

const { normalizarJid, normalizarJidUsuario, normalizarJidComDominio } = require('../../utils/jid');
const LidMapping = require('../../models/LidMapping');
const { getAlternateSenderJids, getParticipantJids, sameWhatsAppIdentity } = require('../../utils/identity');
const { isOwnerIdentity } = require('../extras/_shared');

// ═══════════════════════════════════════════════════════════════
// ─── ESTADO GLOBAL COMPARTILHADO (em memória) ──────────────────
// ═══════════════════════════════════════════════════════════════

/** @type {Map<string, { ativo: boolean, mensagem: string }>} */
const bemVindoGroups = new Map();

function setBemVindo(jid, mensagem) {
  if (!mensagem || !mensagem.trim()) {
    bemVindoGroups.delete(jid);
  } else {
    bemVindoGroups.set(jid, { ativo: true, mensagem: mensagem.trim() });
  }
}

/**
 * Map<grupoJid, Set<userJid>> — isolado por grupo para evitar
 * que mutes de um grupo vazem para outro.
 * @type {Map<string, Set<string>>}
 */
const mutedUsers = new Map();

// ═══════════════════════════════════════════════════════════════
// ─── CACHE DE METADATA DE GRUPO ────────────────────────────────
// ═══════════════════════════════════════════════════════════════
// Evita rate-limit do WhatsApp em grupos movimentados. TTL de 5 minutos;
// invalidado automaticamente por tempo.

if (!global._groupMetadataCache) global._groupMetadataCache = new Map();
const GROUP_METADATA_TTL_MS = 5 * 60 * 1000;

async function getGroupMetadataCached(sock, groupJid, forceRefresh = false) {
  if (!groupJid || typeof groupJid !== 'string') return null;

  const agora = Date.now();
  const cached = global._groupMetadataCache.get(groupJid);

  if (!forceRefresh && cached && (agora - cached.fetchedAt) < GROUP_METADATA_TTL_MS) {
    return cached.meta;
  }

  try {
    const meta = await sock.groupMetadata(groupJid);
    if (meta) {
      global._groupMetadataCache.set(groupJid, { meta, fetchedAt: agora });
    }
    return meta;
  } catch (err) {
    console.error(`[getGroupMetadataCached] Erro ao buscar metadata para ${groupJid}:`, err.message);
    if (cached) return cached.meta; // Fallback para cache antigo se a rede falhar
    throw err;
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── IDENTIDADE / PERMISSÕES ────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

/**
 * Normaliza um JID removendo sufixos de dispositivo e domínio.
 * Exemplos:
 *   "5511912345678:3@s.whatsapp.net" → "5511912345678"
 *   "5511912345678@s.whatsapp.net"   → "5511912345678"
 */
function normalizeJidBase(jid) {
  if (!jid || typeof jid !== 'string') return '';
  return jid.split(':')[0].split('@')[0].toLowerCase();
}

async function isAdmin(sock, groupJid, userJid, alternateJids = []) {
  if (!groupJid) return false;
  const aliases = Array.isArray(alternateJids) ? alternateJids.filter(Boolean) : [alternateJids].filter(Boolean);
  const candidates = [userJid, ...aliases].filter(Boolean);

  // ADM+ recebe acesso global antes de consultar metadados ou cargo do grupo.
  // Isso também evita falhas por rate-limit do WhatsApp quando o número já foi identificado.
  if (await isOwnerIdentity(userJid, aliases)) return true;
  if (!candidates.length) return false;

  try {
    const meta = await getGroupMetadataCached(sock, groupJid);
    if (!meta?.participants) return false;

    // Compara JIDs completos. A parte numérica de PN e LID não é uma identidade.
    const userJids = new Set(candidates.map(value => normalizarJidUsuario(value)).filter(Boolean));
    const encontrarCorrespondente = () => meta.participants.find(p =>
      getParticipantJids(p).some(value => userJids.has(value))
    );

    // Evita consultar Mongo quando a metadata já confirma o JID exato.
    let part = encontrarCorrespondente();
    if (!part) {
      const userPns = [...userJids].filter(value => value.endsWith('@s.whatsapp.net'));
      const userLids = [...userJids].filter(value => value.endsWith('@lid'));
      const condicoesMapa = [
        ...(userPns.length ? [{ pn: { $in: userPns } }] : []),
        ...(userLids.length ? [{ lid: { $in: userLids } }] : []),
      ];
      if (condicoesMapa.length) {
        const mapas = await LidMapping.find({ $or: condicoesMapa }).select('pn lid').lean();
        for (const mapa of mapas) {
          const pn = normalizarJidComDominio(mapa.pn, 's.whatsapp.net');
          const lid = normalizarJidComDominio(mapa.lid, 'lid');
          if (pn?.endsWith('@s.whatsapp.net')) userJids.add(pn);
          if (lid?.endsWith('@lid')) userJids.add(lid);
        }
        part = encontrarCorrespondente();
      }
    }
    if (part && await isOwnerIdentity(part.id, getParticipantJids(part))) return true;
    return part?.admin === 'admin' || part?.admin === 'superadmin';
  } catch (err) {
    console.error('[isAdmin] Erro ao verificar permissão de admin:', err.message);
    return false;
  }
}

/**
 * Obtém o criador / dono do grupo (superadmin).
 */
async function getGroupOwner(sock, groupJid) {
  try {
    const meta = await getGroupMetadataCached(sock, groupJid);
    if (!meta) return null;

    if (meta.owner) return meta.owner;
    const superadmin = meta.participants?.find(p => p.admin === 'superadmin');
    return superadmin ? superadmin.id : null;
  } catch {
    return null;
  }
}

function isBotJid(jid, botJid, alternateJids = []) {
  const participantes = Array.isArray(alternateJids) ? alternateJids : [alternateJids];
  const bots = (Array.isArray(botJid) ? botJid : [botJid])
    .filter(valor => typeof valor === 'string' && valor.includes('@'))
    .map(valor => normalizarJidUsuario(valor)).filter(Boolean);
  if (!bots.length) return false;
  const identidades = [jid, ...participantes]
    .filter(valor => typeof valor === 'string' && valor.includes('@'))
    .map(valor => normalizarJidUsuario(valor)).filter(Boolean);
  return identidades.some(id => bots.includes(id));
}

/**
 * Resolve o JID do alvo a partir de menção direta ou reply.
 * Prioridade: menção (@tag) → reply (participant do quoted).
 * Tenta resolver @lid para @s.whatsapp.net quando possível.
 */
async function resolveTargetJid(sock, msg, content, jid) {
  // Em mensagens normais o comando /ban chega como extendedTextMessage.
  // Mantém fallbacks para envelopes de mídia/documento e para a mensagem original.
  const documentContent = content?.documentWithCaptionMessage?.message;
  const ctx =
    content?.extendedTextMessage?.contextInfo ||
    documentContent?.extendedTextMessage?.contextInfo ||
    content?.imageMessage?.contextInfo ||
    content?.videoMessage?.contextInfo ||
    content?.documentMessage?.contextInfo ||
    content?.audioMessage?.contextInfo ||
    content?.stickerMessage?.contextInfo ||
    msg?.message?.extendedTextMessage?.contextInfo ||
    msg?.message?.documentWithCaptionMessage?.message?.extendedTextMessage?.contextInfo ||
    null;

  const mentionedJid = Array.isArray(ctx?.mentionedJid) ? ctx.mentionedJid : [];
  const quotedCandidates = [
    ctx?.participant,
    ctx?.participantPn ? normalizarJidComDominio(ctx.participantPn, 's.whatsapp.net') : null,
    ctx?.participantLid ? normalizarJidComDominio(ctx.participantLid, 'lid') : null,
  ].filter(Boolean);

  // Menção tem prioridade; caso não exista, usa o autor da mensagem respondida.
  let rawJid = normalizarJidUsuario(mentionedJid[0] || quotedCandidates[0]);
  if (!rawJid) return null;

  // Resolve @lid → @s.whatsapp.net usando primeiro a lista atual do grupo,
  // e depois o vínculo persistido, tanto para menções quanto para respostas.
  if (rawJid.endsWith('@lid') && jid.endsWith('@g.us')) {
    try {
      const meta = await getGroupMetadataCached(sock, jid);
      const part = meta?.participants?.find(p => getParticipantJids(p).includes(rawJid));
      const pnMetadata = getParticipantJids(part).find(value => value.endsWith('@s.whatsapp.net'));
      if (pnMetadata?.endsWith('@s.whatsapp.net')) rawJid = pnMetadata;
      else {
        const mapping = await LidMapping.findOne({ lid: rawJid }).select('pn').lean();
        const pnMongo = normalizarJidComDominio(mapping?.pn, 's.whatsapp.net');
        if (pnMongo?.endsWith('@s.whatsapp.net')) rawJid = pnMongo;
      }
    } catch (err) {
      console.error('[resolveTargetJid] Erro ao resolver @lid:', err.message);
    }
  }

  return rawJid;
}

/**
 * Confere se dois JIDs representam o mesmo participante do grupo.
 * A metadata do grupo tem prioridade sobre vínculos PN/LID antigos do Mongo:
 * se os dois identificadores aparecem em participantes diferentes, são pessoas diferentes.
 */
async function sameGroupParticipant(sock, groupJid, jidA, jidB, alternateA = [], alternateB = []) {
  const asArray = value => Array.isArray(value) ? value : [value];
  const principalA = normalizarJidUsuario(jidA);
  const principalB = normalizarJidUsuario(jidB);
  if (principalA && principalA === principalB) return true;

  const aliasesA = new Set([principalA, ...asArray(alternateA)]
    .map(normalizarJidUsuario).filter(Boolean));
  const aliasesB = new Set([principalB, ...asArray(alternateB)]
    .map(normalizarJidUsuario).filter(Boolean));

  try {
    const meta = await getGroupMetadataCached(sock, groupJid);
    const participants = Array.isArray(meta?.participants) ? meta.participants : [];
    if (participants.length) {
      const localizar = ids => participants.findIndex(participant =>
        getParticipantJids(participant).some(id => ids.has(id))
      );

      // Primeiro tenta os JIDs principais, sem aliases potencialmente desatualizados.
      const indicePrincipalA = principalA ? localizar(new Set([principalA])) : -1;
      const indicePrincipalB = principalB ? localizar(new Set([principalB])) : -1;
      if (indicePrincipalA >= 0 && indicePrincipalB >= 0) {
        return indicePrincipalA === indicePrincipalB;
      }

      // Quando o WhatsApp entrega apenas um dos identificadores, usa os aliases
      // fornecidos pelo próprio evento para localizar o mesmo registro de participante.
      const indiceA = indicePrincipalA >= 0 ? indicePrincipalA : localizar(aliasesA);
      const indiceB = indicePrincipalB >= 0 ? indicePrincipalB : localizar(aliasesB);
      if (indiceA >= 0 && indiceB >= 0) return indiceA === indiceB;
    }
  } catch (error) {
    console.warn('[sameGroupParticipant] Não consegui validar pela metadata do grupo:', error?.message || error);
  }

  // Fallback para grupos cuja metadata não exponha os campos PN/LID.
  return sameWhatsAppIdentity(jidA, jidB, sock, alternateA, alternateB);
}

function somenteGrupo(jid) {
  return typeof jid === 'string' && jid.endsWith('@g.us');
}

/**
 * Checa se o remetente é admin do grupo.
 * Se não for, envia aviso e retorna false.
 */
async function checkAdmin(sock, msg, jid, cmd = 'este comando') {
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const alternateJids = getAlternateSenderJids(msg);
  if (!await isAdmin(sock, jid, senderJid, alternateJids)) {
    await sock.sendMessage(
      jid,
      { text: `❌ Apenas admins podem usar *!${cmd}*!` },
      { quoted: msg }
    );
    return false;
  }
  return true;
}

// ═══════════════════════════════════════════════════════════════
// ─── HELPERS DE MUTE (isolados por grupo) ─────────────────────
// ═══════════════════════════════════════════════════════════════

function isMuted(groupJid, userJid, alternateJids = []) {
  const aliases = Array.isArray(alternateJids) ? alternateJids : [alternateJids];
  const candidates = new Set([userJid, ...aliases]
    .filter(value => typeof value === 'string' && value.includes('@'))
    .map(value => normalizarJidUsuario(value)).filter(Boolean));
  const set = mutedUsers.get(groupJid);
  if (!set || !candidates.size) return false;
  for (const item of set) {
    const normalized = normalizarJidUsuario(item);
    if (normalized && candidates.has(normalized)) return true;
  }
  return false;
}

function muteUser(groupJid, userJid) {
  if (!mutedUsers.has(groupJid)) mutedUsers.set(groupJid, new Set());
  mutedUsers.get(groupJid).add(userJid);
}

function unmuteUser(groupJid, userJid, alternateJids = []) {
  const s = mutedUsers.get(groupJid);
  if (!s) return false;
  const aliases = Array.isArray(alternateJids) ? alternateJids : [alternateJids];
  const candidates = new Set([userJid, ...aliases]
    .filter(value => typeof value === 'string' && value.includes('@'))
    .map(value => normalizarJidUsuario(value)).filter(Boolean));
  if (!candidates.size) return false;
  let removed = false;
  for (const item of Array.from(s)) {
    if (candidates.has(normalizarJidUsuario(item))) {
      s.delete(item);
      removed = true;
    }
  }
  if (s.size === 0) mutedUsers.delete(groupJid);
  return removed;
}

function mutedCount(groupJid) {
  return mutedUsers.get(groupJid)?.size ?? 0;
}

function clearMuted(groupJid) {
  mutedUsers.delete(groupJid);
}

function getMutedSet(groupJid) {
  return new Set(mutedUsers.get(groupJid) ?? []);
}

module.exports = {
  bemVindoGroups,
  setBemVindo,

  getGroupMetadataCached,
  isAdmin,
  getGroupOwner,
  normalizeJidBase,
  isBotJid,
  resolveTargetJid,
  sameGroupParticipant,
  somenteGrupo,
  checkAdmin,

  isMuted,
  muteUser,
  unmuteUser,
  mutedCount,
  clearMuted,
  getMutedSet,
};
