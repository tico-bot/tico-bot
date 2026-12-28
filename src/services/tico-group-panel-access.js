'use strict';

/**
 * Authorizes the web panel from the authenticated account and current group
 * metadata. No global-admin bypass, wallet history or client-provided aliases.
 */
const { isGroupJid, normalizarJidUsuario, getParticipantJids } = require('../utils/identity');

class GroupPanelError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function validGroupId(value) {
  return typeof value === 'string' && value === value.trim() && value.length <= 128
    && /^\d+(?:-\d+)?@g\.us$/u.test(value) && isGroupJid(value);
}
function isAdminParticipant(participant) {
  return participant?.admin === true || participant?.isAdmin === true
    || ['admin', 'superadmin'].includes(String(participant?.admin || '').toLowerCase());
}
function participantFor(metadata, rawId) {
  const identity = normalizarJidUsuario(rawId);
  if (!identity || !Array.isArray(metadata?.participants)) return null;
  const matches = metadata.participants.filter(p => getParticipantJids(p).includes(identity));
  return matches.length === 1 ? matches[0] : null;
}
function participantRole(participant, metadata) {
  if (!participant) return 'member';
  const owner = normalizarJidUsuario(metadata?.owner);
  if (String(participant.admin).toLowerCase() === 'superadmin'
      || (owner && participantFor(metadata, owner) === participant)) return 'owner';
  return isAdminParticipant(participant) ? 'admin' : 'member';
}
function createGroupPanelAccess({ getBotSock, loadConfig }) {
  function getSocket() {
    const sock = getBotSock();
    if (!sock || !sock.user || typeof sock.groupMetadata !== 'function') {
      throw new GroupPanelError(503, 'O Tico está desconectado. Tente novamente em instantes.');
    }
    return sock;
  }

  async function authorize(identity, jid, capability = 'read') {
    if (!validGroupId(jid)) throw new GroupPanelError(400, 'Grupo inválido.');
    const sock = getSocket();
    let metadata;
    try {
      // Deliberately bypass the generic stale-on-error cache for authorization.
      metadata = await sock.groupMetadata(jid);
    } catch {
      throw new GroupPanelError(503, 'Não foi possível confirmar as permissões do grupo.');
    }
    if (!Array.isArray(metadata?.participants) || (metadata.id && metadata.id !== jid)) {
      throw new GroupPanelError(503, 'Não foi possível confirmar as permissões do grupo.');
    }
    const participant = participantFor(metadata, identity);
    if (!participant) throw new GroupPanelError(403, 'Você não possui acesso a este grupo.');
    const bot = participantFor(metadata, sock.user.id) || participantFor(metadata, sock.user.lid);
    if (!bot) throw new GroupPanelError(503, 'Não foi possível confirmar a presença do Tico neste grupo.');
    let role = participantRole(participant, metadata);
    const config = await loadConfig(jid);
    if (role === 'member') {
      const configured = new Set((config?.moderadores || []).map(normalizarJidUsuario).filter(Boolean));
      const identifiers = getParticipantJids(participant);
      const moderator = identifiers.some(id => configured.has(id)
        && metadata.participants.filter(p => getParticipantJids(p).includes(id)).length === 1);
      if (moderator) role = 'moderator';
    }
    if (role === 'member' || (capability !== 'read' && role === 'moderator')) {
      throw new GroupPanelError(403, 'Você não possui permissão para esta operação.');
    }
    return {
      jid, sock, metadata, participant, config, role, botAdmin: isAdminParticipant(bot),
      canConfigure: role !== 'moderator',
    };
  }

  async function list(identity) {
    const sock = getSocket();
    let groups;
    try { groups = await sock.groupFetchAllParticipating(); }
    catch { throw new GroupPanelError(503, 'Não foi possível consultar os grupos do Tico.'); }
    if (!groups || typeof groups !== 'object') {
      throw new GroupPanelError(503, 'Não foi possível consultar os grupos do Tico.');
    }
    const result = [];
    // Discovery can be cached by Baileys. Every returned group is confirmed
    // separately from current metadata by authorize(). No stale roles returned.
    for (const [jid, metadata] of Object.entries(groups)) {
      if (!validGroupId(jid) || !participantFor(metadata, identity)) continue;
      try {
        const access = await authorize(identity, jid);
        result.push({
          id: jid, name: String(access.metadata.subject || 'Grupo sem nome').slice(0, 160),
          role: access.role, members: access.metadata.participants.length,
          botAdmin: access.botAdmin, canConfigure: access.canConfigure,
        });
      } catch (error) {
        if (error.status !== 403) throw error;
      }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }
  return { authorize, list };
}
module.exports = { createGroupPanelAccess, GroupPanelError, validGroupId, participantFor, participantRole, isAdminParticipant };
