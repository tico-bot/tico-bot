'use strict';

const {
  createTicoCommunitySubscriptionModel,
} = require('../../models/billing/TicoCommunitySubscription');
const {
  CODIGOS_ERRO,
  normalizarGroupId,
  podeVincularGrupo,
  podeDesvincularGrupo,
  assinaturaComunidadeAtiva,
} = require('./politica');

function aliasesValidos(identity = {}) {
  return [...new Set([
    ...(Array.isArray(identity.aliases) ? identity.aliases : []),
    identity.ownerJid,
  ].filter(value => typeof value === 'string' && value.includes('@')))];
}

function pertenceAoResponsavel(subscription, aliases) {
  if (!subscription || !aliases.length) return false;
  const identitySet = new Set(aliases);
  if (subscription.ownerJid && identitySet.has(subscription.ownerJid)) return true;
  return (subscription.ownerAliases || []).some(alias => identitySet.has(alias));
}

async function resolveLean(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

/**
 * Gerencia os grupos vinculados a uma assinatura comunitária.
 * As alterações usam __v como compare-and-swap para impedir que duas operações
 * simultâneas ultrapassem o limite de dois grupos ou sobrescrevam uma remoção.
 */
function createCommunityGroupManager({
  databaseManager,
  modelFactory = createTicoCommunitySubscriptionModel,
  now = () => new Date(),
  maxRetries = 3,
} = {}) {
  if (!databaseManager || typeof databaseManager.connect !== 'function') {
    throw new TypeError('Informe o gerenciador da conexão secundária.');
  }

  let modelPromise = null;
  async function getModel() {
    if (!modelPromise) {
      modelPromise = Promise.resolve()
        .then(() => databaseManager.connect())
        .then(connection => modelFactory(connection))
        .catch(error => {
          modelPromise = null;
          throw error;
        });
    }
    return modelPromise;
  }

  async function findOwnedSubscription(communityId, identity) {
    const aliases = aliasesValidos(identity);
    if (!aliases.length) return { ok: false, reason: 'IDENTITY_REQUIRED' };
    const Model = await getModel();
    const subscription = await resolveLean(Model.findOne({
      communityId: String(communityId || '').trim().toUpperCase(),
    }));
    if (!subscription) return { ok: false, reason: 'SUBSCRIPTION_NOT_FOUND' };
    if (!pertenceAoResponsavel(subscription, aliases)) {
      return { ok: false, reason: 'NOT_OWNER' };
    }
    return { ok: true, subscription, aliases };
  }

  async function listOwnedSubscriptions(identity) {
    const aliases = aliasesValidos(identity);
    if (!aliases.length) return [];
    const Model = await getModel();
    const rows = await resolveLean(Model.find({
      $or: [
        { ownerJid: { $in: aliases } },
        { ownerAliases: { $in: aliases } },
      ],
    }));
    return (Array.isArray(rows) ? rows : [])
      .filter(subscription => pertenceAoResponsavel(subscription, aliases));
  }

  async function addGroup({
    communityId,
    identity,
    groupId,
    groupName = null,
    parentCommunityId,
    parentCommunityName = null,
  } = {}) {
    const normalizedGroupId = normalizarGroupId(groupId);
    const normalizedParentId = normalizarGroupId(parentCommunityId);
    if (!normalizedGroupId || !normalizedParentId) {
      return { ok: false, reason: CODIGOS_ERRO.INVALID_GROUP };
    }

    const owned = await findOwnedSubscription(communityId, identity);
    if (!owned.ok) return owned;
    const Model = await getModel();

    for (let attempt = 0; attempt < maxRetries; attempt += 1) {
      const current = await resolveLean(Model.findOne({
        communityId: owned.subscription.communityId,
      }));
      if (!current || !pertenceAoResponsavel(current, owned.aliases)) {
        return { ok: false, reason: 'NOT_OWNER' };
      }

      const decision = podeVincularGrupo(current, normalizedGroupId, now());
      if (!decision.allowed) return { ok: false, reason: decision.code };

      if (current.whatsappCommunityId &&
          current.whatsappCommunityId !== normalizedParentId) {
        return {
          ok: false,
          reason: 'DIFFERENT_WHATSAPP_COMMUNITY',
          expectedCommunityId: current.whatsappCommunityId,
        };
      }

      const linkedElsewhere = await resolveLean(Model.findOne({
        'groups.groupId': normalizedGroupId,
        communityId: { $ne: current.communityId },
      }));
      if (linkedElsewhere) {
        return { ok: false, reason: 'GROUP_ALREADY_LINKED' };
      }

      const version = Number.isInteger(current.__v) ? current.__v : 0;
      const groups = (current.groups || []).map(group => ({
        groupId: group.groupId,
        groupName: group.groupName || null,
        linkedAt: group.linkedAt || now(),
      }));
      groups.push({
        groupId: normalizedGroupId,
        groupName: String(groupName || '').trim().slice(0, 120) || null,
        linkedAt: now(),
      });

      try {
        const updated = await Model.findOneAndUpdate(
          {
            communityId: current.communityId,
            __v: version,
            status: 'active',
            expiresAt: { $gt: now() },
          },
          {
            $set: {
              groups,
              whatsappCommunityId: normalizedParentId,
              whatsappCommunityName: String(parentCommunityName || '').trim().slice(0, 120) || null,
            },
            $inc: { __v: 1 },
          },
          { returnDocument: 'after', runValidators: true },
        );
        if (updated) {
          return {
            ok: true,
            subscription: updated,
            group: groups[groups.length - 1],
          };
        }
      } catch (error) {
        if (error?.code === 11000) return { ok: false, reason: 'GROUP_ALREADY_LINKED' };
        throw error;
      }
    }

    return { ok: false, reason: 'CONCURRENT_UPDATE' };
  }

  async function removeGroup({ communityId, identity, groupId } = {}) {
    const normalizedGroupId = normalizarGroupId(groupId);
    if (!normalizedGroupId) {
      return { ok: false, reason: CODIGOS_ERRO.INVALID_GROUP };
    }

    const owned = await findOwnedSubscription(communityId, identity);
    if (!owned.ok) return owned;
    const Model = await getModel();

    for (let attempt = 0; attempt < maxRetries; attempt += 1) {
      const current = await resolveLean(Model.findOne({
        communityId: owned.subscription.communityId,
      }));
      if (!current || !pertenceAoResponsavel(current, owned.aliases)) {
        return { ok: false, reason: 'NOT_OWNER' };
      }

      const decision = podeDesvincularGrupo(current, normalizedGroupId, now());
      if (!decision.allowed) return { ok: false, reason: decision.code };

      const groups = (current.groups || []).filter(group =>
        group.groupId !== normalizedGroupId
      );
      const version = Number.isInteger(current.__v) ? current.__v : 0;
      const updated = await Model.findOneAndUpdate(
        {
          communityId: current.communityId,
          __v: version,
          status: 'active',
          expiresAt: { $gt: now() },
        },
        {
          $set: groups.length
            ? { groups }
            : { groups, whatsappCommunityId: null, whatsappCommunityName: null },
          $inc: { __v: 1 },
        },
        { returnDocument: 'after', runValidators: true },
      );
      if (updated) return { ok: true, subscription: updated, removedGroupId: normalizedGroupId };
    }

    return { ok: false, reason: 'CONCURRENT_UPDATE' };
  }

  async function transferGroup({
    communityId,
    identity,
    originGroupId,
    destinationGroupId,
    groupName = null,
    parentCommunityId,
    parentCommunityName = null,
    requestId,
  } = {}) {
    const request = String(requestId || '').trim().toUpperCase();
    const origin = normalizarGroupId(originGroupId);
    const destination = normalizarGroupId(destinationGroupId);
    const parent = normalizarGroupId(parentCommunityId);
    if (!origin || !destination || !parent || origin === destination || !request) {
      return { ok: false, reason: CODIGOS_ERRO.INVALID_GROUP };
    }

    const owned = await findOwnedSubscription(communityId, identity);
    if (!owned.ok) return owned;
    const Model = await getModel();

    for (let attempt = 0; attempt < maxRetries; attempt += 1) {
      const current = await resolveLean(Model.findOne({
        communityId: owned.subscription.communityId,
      }));
      if (!current || !pertenceAoResponsavel(current, owned.aliases)) {
        return { ok: false, reason: 'NOT_OWNER' };
      }
      if (!assinaturaComunidadeAtiva(current, now())) {
        return { ok: false, reason: 'INACTIVE_SUBSCRIPTION' };
      }
      if (!current.whatsappCommunityId || current.whatsappCommunityId !== parent) {
        return {
          ok: false,
          reason: 'DIFFERENT_WHATSAPP_COMMUNITY',
          expectedCommunityId: current.whatsappCommunityId,
        };
      }

      const groups = (current.groups || []).map(group => ({
        groupId: group.groupId,
        groupName: group.groupName || null,
        linkedAt: group.linkedAt || now(),
      }));
      const originIndex = groups.findIndex(group => group.groupId === origin);
      const destinationIndex = groups.findIndex(group => group.groupId === destination);
      const reservationMatches = current.freeGroupTransferPendingRequestId === request;
      const alreadyCompleted = current.lastFreeGroupTransferRequestId === request;
      if (!reservationMatches && !alreadyCompleted) {
        return { ok: false, reason: 'RESERVATION_MISMATCH' };
      }
      if (originIndex < 0 && destinationIndex >= 0) {
        return { ok: true, subscription: current, originGroupId: origin, destinationGroupId: destination, idempotent: true };
      }
      if (originIndex < 0) return { ok: false, reason: 'GROUP_NOT_LINKED' };
      if (destinationIndex >= 0) {
        return { ok: false, reason: 'DUPLICATE_GROUP' };
      }

      const linkedElsewhere = await resolveLean(Model.findOne({
        'groups.groupId': destination,
        communityId: { $ne: current.communityId },
      }));
      if (linkedElsewhere) return { ok: false, reason: 'GROUP_ALREADY_LINKED' };

      groups[originIndex] = {
        groupId: destination,
        groupName: String(groupName || '').trim().slice(0, 120) || null,
        linkedAt: now(),
      };
      const version = Number.isInteger(current.__v) ? current.__v : 0;
      try {
        const updated = await Model.findOneAndUpdate(
          {
            communityId: current.communityId,
            __v: version,
            status: 'active',
            expiresAt: { $gt: now() },
            freeGroupTransferPendingRequestId: request,
          },
          {
            $set: {
              groups,
              whatsappCommunityName: String(parentCommunityName || current.whatsappCommunityName || '').trim().slice(0, 120) || null,
              lastFreeGroupTransferAt: now(),
              lastFreeGroupTransferRequestId: request,
            },
            $unset: {
              freeGroupTransferPendingRequestId: 1,
              freeGroupTransferReservedAt: 1,
            },
            $inc: { __v: 1 },
          },
          { returnDocument: 'after', runValidators: true },
        );
        if (updated) {
          return {
            ok: true,
            subscription: updated,
            originGroupId: origin,
            destinationGroupId: destination,
          };
        }
      } catch (error) {
        if (error?.code === 11000) return { ok: false, reason: 'GROUP_ALREADY_LINKED' };
        throw error;
      }
    }
    return { ok: false, reason: 'CONCURRENT_UPDATE' };
  }

  return {
    findOwnedSubscription,
    listOwnedSubscriptions,
    addGroup,
    removeGroup,
    transferGroup,
  };
}

const { connectSecondaryDatabase } = require('./conexao-secundaria');
const managerPadrao = createCommunityGroupManager({
  databaseManager: { connect: connectSecondaryDatabase },
});

module.exports = {
  aliasesValidos,
  pertenceAoResponsavel,
  createCommunityGroupManager,
  findOwnedCommunitySubscription: (...args) => managerPadrao.findOwnedSubscription(...args),
  listOwnedCommunitySubscriptions: (...args) => managerPadrao.listOwnedSubscriptions(...args),
  addCommunityGroup: (...args) => managerPadrao.addGroup(...args),
  removeCommunityGroup: (...args) => managerPadrao.removeGroup(...args),
  transferCommunityGroup: (...args) => managerPadrao.transferGroup(...args),
};
