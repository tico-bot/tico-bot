'use strict';

const GrupoConfig = require('../models/GrupoConfig');
const {
  getParticipantJids,
  normalizarJidUsuario,
  isGroupJid,
} = require('../utils/identity');
const {
  getGroupMetadataCached,
  getVerifiedGroupParticipant,
  isAdmin,
} = require('../handlers/grupo/helpers');
const {
  getCachedGrupoConfig,
  invalidateGrupoConfigCache,
} = require('./tico-router/group-config-cache');

const MODERATOR_COMMAND_POLICIES = Object.freeze({
  ban: Object.freeze(['individual']),
  mute: Object.freeze(['individual']),
  desmute: Object.freeze(['individual']),
  mutados: Object.freeze(['read']),
  reportar: Object.freeze(['individual']),
  rmreporte: Object.freeze(['individual']),
  delete: Object.freeze(['quoted']),
  filtros: Object.freeze(['read']),
  rmfig: Object.freeze(['individual']),
  permfig: Object.freeze(['individual']),
  figbanidas: Object.freeze(['read']),
  fig: Object.freeze(['manage']),
  figadv: Object.freeze(['manage']),
  figban: Object.freeze(['manage']),
});

function normalizeModeratorJids(values) {
  const list = Array.isArray(values) ? values : [values];
  return [...new Set(list.map(normalizarJidUsuario).filter(Boolean))];
}

function normalizeCommandName(command) {
  return String(command || '')
    .trim()
    .toLowerCase()
    .replace(/^[!.,/#]+/u, '')
    .split(/\s+/u)[0];
}

function createGroupModeratorService(overrides = {}) {
  const ConfigModel = overrides.GrupoConfig || GrupoConfig;
  const getConfig = overrides.getCachedGrupoConfig || getCachedGrupoConfig;
  const invalidateConfig = overrides.invalidateGrupoConfigCache || invalidateGrupoConfigCache;
  const getMetadata = overrides.getGroupMetadataCached || getGroupMetadataCached;
  const verifyParticipant = overrides.getVerifiedGroupParticipant || getVerifiedGroupParticipant;
  const getJids = overrides.getParticipantJids || getParticipantJids;
  const checkAdmin = overrides.isAdmin || isAdmin;

  async function getConfiguredModeratorJids(groupJid) {
    if (!isGroupJid(groupJid)) return [];
    const config = await getConfig(groupJid);
    return normalizeModeratorJids(config?.moderadores || []);
  }

  async function getModeratorRoleStatusForJids(groupJid, participantJids, sock) {
    if (!isGroupJid(groupJid)) return 'unverified';
    const stored = new Set(await getConfiguredModeratorJids(groupJid));
    if (!stored.size) return 'none';

    const candidates = new Set(normalizeModeratorJids(participantJids));
    if (!candidates.size || !sock) return 'unverified';

    let metadata;
    try {
      // Permissões de moderador dependem de uma metadata nova, não de uma
      // associação PN/LID que possa ter ficado ambígua depois do cache.
      metadata = await getMetadata(sock, groupJid, true);
    } catch {
      return 'unverified';
    }
    if (!Array.isArray(metadata?.participants)) return 'unverified';

    const participantEntries = metadata.participants.map(participant => ({
      participant,
      identifiers: normalizeModeratorJids(getJids(participant)),
    }));
    const appearances = new Map();
    for (const entry of participantEntries) {
      for (const identifier of entry.identifiers) {
        appearances.set(identifier, (appearances.get(identifier) || 0) + 1);
      }
    }

    // Identifica o participante apenas pelos aliases que apontam para um
    // único registo. Um PN duplicado não pode sobrepor um LID único, mas
    // também não pode conceder o cargo a outro LID que partilhe esse PN.
    const uniqueCandidates = new Set(
      [...candidates].filter(identifier => appearances.get(identifier) === 1)
    );
    if (!uniqueCandidates.size) {
      return [...candidates].some(identifier => appearances.get(identifier) > 1)
        ? 'ambiguous'
        : 'unverified';
    }

    const matches = participantEntries.filter(entry =>
      entry.identifiers.some(identifier => uniqueCandidates.has(identifier))
    );
    if (matches.length !== 1) return 'ambiguous';

    const targetIdentifiers = matches[0].identifiers;
    if (!targetIdentifiers.length) return 'unverified';

    const storedMatches = targetIdentifiers.filter(identifier => stored.has(identifier));
    if (!storedMatches.length) return 'none';

    // Pelo menos um identificador guardado precisa de ser único e pertencer
    // ao participante confirmado; aliases guardados mas partilhados são ignorados.
    return storedMatches.some(identifier => appearances.get(identifier) === 1)
      ? 'active'
      : 'ambiguous';
  }

  async function hasModeratorRoleForJids(groupJid, participantJids, sock) {
    return await getModeratorRoleStatusForJids(groupJid, participantJids, sock) === 'active';
  }

  async function isTicoModerator(sock, groupJid, userJid, alternateJids = []) {
    if (!isGroupJid(groupJid) || typeof userJid !== 'string') return false;
    try {
      const participant = await verifyParticipant(sock, groupJid, userJid, alternateJids);
      if (!participant) return false;
      return hasModeratorRoleForJids(groupJid, getJids(participant), sock);
    } catch {
      return false;
    }
  }

  function isModeratorCommandAllowed(command, operation = 'individual') {
    const canonicalCommand = normalizeCommandName(command);
    const allowedOperations = MODERATOR_COMMAND_POLICIES[canonicalCommand];
    return Boolean(allowedOperations && allowedOperations.includes(operation));
  }

  async function getGroupCommandPermissionStatus({
    sock,
    groupJid,
    userJid,
    alternateJids = [],
    command,
    operation = 'individual',
  } = {}) {
    const denied = {
      allowed: false,
      isAdmin: false,
      isModerator: false,
      moderatorRoleStatus: 'unverified',
    };
    if (!isGroupJid(groupJid) || typeof userJid !== 'string') return denied;

    try {
      if (await checkAdmin(sock, groupJid, userJid, alternateJids, { forceRefresh: true })) {
        return {
          allowed: true,
          isAdmin: true,
          isModerator: false,
          moderatorRoleStatus: 'administrator',
        };
      }

      // Mesmo quando o escopo do comando não é permitido (por exemplo, @all),
      // confirma o cargo para que a tentativa seja auditada como moderador.
      const participant = await verifyParticipant(sock, groupJid, userJid, alternateJids);
      if (!participant) return denied;

      const moderatorRoleStatus = await getModeratorRoleStatusForJids(
        groupJid,
        getJids(participant),
        sock,
      );
      const isModerator = moderatorRoleStatus === 'active';
      const legacyAllowed = isModerator && isModeratorCommandAllowed(command, operation);
      let granted = false;
      // O cargo legado não depende da coleção nova. Cargos novos falham fechados.
      if (!legacyAllowed && typeof sock?.groupMetadata === 'function') {
        try {
          const governance = require('./tico-group-governance');
          const metadata = await sock.groupMetadata(groupJid);
          const current = require('./tico-group-panel-access').participantFor(metadata, userJid);
          const verified = governance.verifiedIds(metadata, current);
          granted = await governance.permits(groupJid, verified, normalizeCommandName(command), operation);
        } catch { /* nunca concede o cargo novo sem verificação */ }
      }
      const allowed = legacyAllowed || granted;

      return {
        allowed,
        isAdmin: false,
        isModerator: isModerator || granted,
        moderatorRoleStatus: granted ? 'custom' : moderatorRoleStatus,
      };
    } catch {
      return denied;
    }
  }

  async function hasGroupCommandPermission(options = {}) {
    const status = await getGroupCommandPermissionStatus(options);
    return status.allowed;
  }

  async function addModeratorIdentities(groupJid, participantJids) {
    if (!isGroupJid(groupJid)) throw new TypeError('O grupo informado não é válido.');
    const identifiers = normalizeModeratorJids(participantJids);
    if (!identifiers.length) throw new TypeError('O participante não possui identificadores PN/LID válidos.');

    const update = {
      $setOnInsert: { idGrupo: groupJid },
      $addToSet: { moderadores: { $each: identifiers } },
    };
    let result;
    try {
      result = await ConfigModel.updateOne(
        { idGrupo: groupJid },
        update,
        { upsert: true, setDefaultsOnInsert: true, runValidators: true },
      );
    } catch (error) {
      // Duas primeiras concessões podem disputar o upsert do documento único
      // do grupo. Se outra requisição o criou primeiro, repete sem upsert.
      const duplicateGroupInsert = Number(error?.code) === 11000
        && (!error?.keyPattern || Object.prototype.hasOwnProperty.call(error.keyPattern, 'idGrupo'));
      if (!duplicateGroupInsert) throw error;

      result = await ConfigModel.updateOne(
        { idGrupo: groupJid },
        { $addToSet: { moderadores: { $each: identifiers } } },
        { runValidators: true },
      );
    }

    invalidateConfig(groupJid);
    return {
      identifiers,
      changed: Number(result?.modifiedCount || 0) > 0 || Number(result?.upsertedCount || 0) > 0,
    };
  }

  async function removeModeratorIdentities(groupJid, participantJids) {
    if (!isGroupJid(groupJid)) throw new TypeError('O grupo informado não é válido.');
    const identifiers = normalizeModeratorJids(participantJids);
    if (!identifiers.length) throw new TypeError('O participante não possui identificadores PN/LID válidos.');

    const result = await ConfigModel.updateOne(
      { idGrupo: groupJid },
      { $pull: { moderadores: { $in: identifiers } } },
      { runValidators: true },
    );

    invalidateConfig(groupJid);
    return {
      identifiers,
      changed: Number(result?.modifiedCount || 0) > 0,
    };
  }

  async function listActiveGroupModerators(sock, groupJid) {
    if (!isGroupJid(groupJid)) throw new TypeError('O grupo informado não é válido.');

    const [storedIds, metadata] = await Promise.all([
      getConfiguredModeratorJids(groupJid),
      getMetadata(sock, groupJid, true),
    ]);

    if (!Array.isArray(metadata?.participants)) {
      throw new Error('Não foi possível consultar a lista actual de participantes do grupo.');
    }
    if (!storedIds.length) return [];

    const stored = new Set(storedIds);
    const appearances = new Map();
    const participants = metadata.participants
      .filter(Boolean)
      .map(participant => ({
        participant,
        identifiers: normalizeModeratorJids(getJids(participant)),
      }));

    for (const entry of participants) {
      for (const identifier of entry.identifiers) {
        if (!stored.has(identifier)) continue;
        appearances.set(identifier, (appearances.get(identifier) || 0) + 1);
      }
    }

    return participants
      .filter(entry => entry.identifiers.some(identifier =>
        stored.has(identifier) && appearances.get(identifier) === 1
      ))
      .map(entry => entry.participant);
  }

  return {
    getConfiguredModeratorJids,
    getModeratorRoleStatusForJids,
    hasModeratorRoleForJids,
    isTicoModerator,
    getGroupCommandPermissionStatus,
    isModeratorCommandAllowed,
    hasGroupCommandPermission,
    addModeratorIdentities,
    removeModeratorIdentities,
    listActiveGroupModerators,
  };
}

const defaultService = createGroupModeratorService();

module.exports = {
  MODERATOR_COMMAND_POLICIES,
  normalizeModeratorJids,
  normalizeCommandName,
  createGroupModeratorService,
  ...defaultService,
};
