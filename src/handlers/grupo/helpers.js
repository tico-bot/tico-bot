'use strict';

const { normalizarJid, normalizarJidUsuario, normalizarJidComDominio, resolveIdentityAliases, resolveIdentityMappings, resolvePhoneAndJid, isGroupJid } = require('../../utils/identity');
const { getAlternateSenderJids, getParticipantJids, sameWhatsAppIdentity } = require('../../utils/identity');
const { isOwnerJid } = require('../extras/_shared');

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

const { createAsyncTtlCache } = require('../../services/tico-cache');

const GROUP_METADATA_TTL_MS = 5 * 60 * 1000;

// Mantém o Map global e o formato { meta, fetchedAt } por compatibilidade com
// componentes que validam a metadata confirmada do grupo antes de autorizar.
function getGroupMetadataStore() {
  if (!(global._groupMetadataCache instanceof Map)) {
    global._groupMetadataCache = new Map();
  }
  return global._groupMetadataCache;
}

const groupMetadataCache = createAsyncTtlCache({
  getCache: getGroupMetadataStore,
  ttlMs: GROUP_METADATA_TTL_MS,
  readValue: entry => entry?.meta,
  readTimestamp: entry => entry?.fetchedAt,
  createEntry: (meta, fetchedAt) => ({ meta, fetchedAt }),
  shouldCache: meta => Boolean(meta),
  staleOnError: true,
  onError: ({ key, error }) => {
    console.error(`[getGroupMetadataCached] Erro ao buscar metadata para ${key}:`, error?.message || error);
  },
});

function invalidateGroupMetadataCached(groupJid) {
  if (typeof groupJid !== 'string' || !groupJid) return false;
  return groupMetadataCache.invalidate(groupJid);
}

function clearGroupMetadataCache() {
  return groupMetadataCache.clear();
}

async function getGroupMetadataCached(sock, groupJid, forceRefresh = false) {
  if (!groupJid || typeof groupJid !== 'string') return null;
  return groupMetadataCache.getOrLoad(
    groupJid,
    () => sock.groupMetadata(groupJid),
    { forceRefresh }
  );
}

/**
 * Resolve um identificador de mensagem para exactamente um participante da
 * metadata actual do grupo. PN/LID alternativos ajudam a localizar o registo,
 * mas qualquer conflito entre participantes faz a resolução falhar.
 */
async function getVerifiedGroupParticipant(sock, groupJid, senderJid, senderAlternateJids = []) {
  if (!isGroupJid(groupJid) || typeof senderJid !== 'string') return null;
  const primaryJid = normalizarJidUsuario(senderJid);
  if (!primaryJid) return null;

  const candidateJids = new Set([
    primaryJid,
    ...(Array.isArray(senderAlternateJids) ? senderAlternateJids : [senderAlternateJids]),
  ].map(normalizarJidUsuario).filter(Boolean));

  const findMatchingParticipants = participants => {
    if (!Array.isArray(participants)) return [];
    return participants.filter(participant =>
      getParticipantJids(participant).some(candidate => candidateJids.has(candidate))
    );
  };

  try {
    let metadata = await getGroupMetadataCached(sock, groupJid);
    if (!Array.isArray(metadata?.participants)) return null;

    let matches = findMatchingParticipants(metadata.participants);
    if (matches.length !== 1) {
      metadata = await getGroupMetadataCached(sock, groupJid, true);
      if (!Array.isArray(metadata?.participants)) return null;
      matches = findMatchingParticipants(metadata.participants);
    }

    return matches.length === 1 ? matches[0] : null;
  } catch (error) {
    console.warn('[getVerifiedGroupParticipant] Não foi possível validar a identidade:', error?.message || error);
    return null;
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

async function isAdmin(sock, groupJid, userJid, alternateJids = [], options = {}) {
  if (!groupJid || typeof userJid !== 'string') return false;

  // Para autorização, somente o JID principal do evento pode iniciar a busca.
  // Um alias PN/LID recebido junto da mensagem nunca concede acesso global.
  const primaryJid = normalizarJidUsuario(userJid);
  if (!primaryJid) return false;

  // ADM Supremo continua global: PN principal é confirmado diretamente; um LID
  // só herda a permissão por um vínculo persistido a partir de metadata do grupo.
  if (isOwnerJid(primaryJid)) return true;
  if (primaryJid.endsWith('@lid')) {
    const verifiedMappings = await resolveIdentityMappings([primaryJid], { verifiedOnly: true });
    if (verifiedMappings.some(mapping =>
      mapping.lid === primaryJid && isOwnerJid(mapping.pn)
    )) return true;
  }

  try {
    let meta = await getGroupMetadataCached(sock, groupJid, options.forceRefresh === true);
    if (!Array.isArray(meta?.participants)) return false;

    // A própria metadata do grupo é a fonte de autoridade para relacionar PN/LID.
    // Exigimos exatamente um participante correspondente; ambiguidades falham fechadas.
    let matches = meta.participants.filter(participant =>
      getParticipantJids(participant).includes(primaryJid)
    );

    // Um cache desatualizado não deve transformar um administrador legítimo
    // em membro comum. Se não houver correspondência, consulta a metadata atual
    // uma única vez, ainda exigindo o JID principal do evento.
    if (matches.length === 0 && options.forceRefresh !== true) {
      meta = await getGroupMetadataCached(sock, groupJid, true);
      if (!Array.isArray(meta?.participants)) return false;
      matches = meta.participants.filter(participant =>
        getParticipantJids(participant).includes(primaryJid)
      );
    }
    if (matches.length !== 1) return false;

    const participant = matches[0];
    const verifiedParticipantJids = getParticipantJids(participant);

    // O proprietário global só é reconhecido a partir das identidades que a
    // metadata atual associa ao participante principal, nunca de aliases da mensagem
    // nem de vínculos PN/LID recuperados apenas do Mongo.
    if (isOwnerJid(verifiedParticipantJids)) return true;

    const cargo = String(participant?.admin || '').toLowerCase();
    return participant?.admin === true ||
      participant?.isAdmin === true ||
      cargo === 'admin' ||
      cargo === 'superadmin';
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
async function resolveTargetJid(sock, msg, content, jid, options = {}) {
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

  // O modo estrito impede que um vínculo PN/LID histórico do Mongo substitua
  // a identidade escolhida. A gestão de cargos valida o alvo directamente
  // contra a metadata actual do grupo antes de alterar permissões.
  if (rawJid.endsWith('@lid') && jid.endsWith('@g.us')) {
    try {
      const meta = await getGroupMetadataCached(sock, jid);

      if (options.resolveStoredLidMapping === false) {
        const matches = (meta?.participants || []).filter(participant =>
          getParticipantJids(participant).includes(rawJid)
        );
        if (matches.length === 1) {
          const pnMetadata = getParticipantJids(matches[0]).find(value =>
            value.endsWith('@s.whatsapp.net')
          );
          if (pnMetadata) {
            const pnMatches = (meta?.participants || []).filter(participant =>
              getParticipantJids(participant).includes(pnMetadata)
            );
            // Não transforma um LID unívoco num PN partilhado por pessoas
            // diferentes. Mantém o LID para a validação estrita do chamador.
            if (pnMatches.length === 1) return pnMetadata;
          }
        }
        // Sem correspondência única na metadata, preserva o LID original.
        // O chamador pode rejeitá-lo sem recorrer a um vínculo histórico.
      } else {
        // Mantém o comportamento de compatibilidade dos handlers existentes.
        const participant = meta?.participants?.find(item =>
          getParticipantJids(item).includes(rawJid)
        );
        const pnMetadata = getParticipantJids(participant).find(value =>
          value.endsWith('@s.whatsapp.net')
        );
        if (pnMetadata?.endsWith('@s.whatsapp.net')) rawJid = pnMetadata;
        else {
          const resolved = await resolvePhoneAndJid(rawJid, sock);
          if (resolved.pnJid?.endsWith('@s.whatsapp.net')) rawJid = resolved.pnJid;
        }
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
async function checkAdmin(sock, msg, jid, cmd = 'este comando', options = {}) {
  const senderJid = msg.key.participant || msg.key.remoteJid;
  const alternateJids = getAlternateSenderJids(msg);
  if (!await isAdmin(sock, jid, senderJid, alternateJids, options)) {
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
  // Cancel pending removals for every verified alias, including PN/LID.
  if (global._muteTimers instanceof Map) {
    const prefix = 'mute:' + groupJid + ':';
    for (const [key, timer] of global._muteTimers) {
      if (key.startsWith(prefix) && candidates.has(normalizarJidUsuario(key.slice(prefix.length)))) {
        clearTimeout(timer); global._muteTimers.delete(key);
      }
    }
  }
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
  invalidateGroupMetadataCached,
  clearGroupMetadataCache,
  getVerifiedGroupParticipant,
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
