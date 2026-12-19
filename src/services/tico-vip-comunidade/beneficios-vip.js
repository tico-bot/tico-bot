'use strict';

const {
  getLifetimeCommunityGrantForGroup,
  getLifetimeCommunityGrantsForOwner,
  createLifetimeCommunityGrantSubscription,
} = require('../../config/tico-vip-comunidade-vitalicio');

function validDedicatedNumber(value) {
  return typeof value === 'string' && /^\+?[0-9]{8,15}$/.test(value.trim());
}

function isSecondaryInstance(env = process.env) {
  return String(env.TICO_INSTANCE_ROLE || 'primary').trim().toLowerCase() === 'secondary';
}

function hasSecondaryDatabase(env = process.env) {
  return Boolean(String(env.TICO_SECONDARY_MONGO_URI || '').trim());
}

function resolveRuntime(runtimeOverride) {
  return runtimeOverride || require('./runtime');
}

/**
 * A elegibilidade comunitária vem de uma concessão vitalícia explícita no
 * processo principal ou de uma assinatura paga na respectiva instância dedicada.
 * O número principal não herda permissões de assinaturas de outros clientes.
 */
async function getActiveCommunitySubscriptionForGroup(groupId, {
  runtime,
  instanceRole,
  secondaryMongoUri,
  instanceId,
  env = process.env,
  now = new Date(),
} = {}) {
  const role = String(instanceRole ?? (isSecondaryInstance(env) ? 'secondary' : 'primary'))
    .trim().toLowerCase();

  // Concessões vitalícias estáticas pertencem ao número principal e não
  // dependem de assinatura, banco secundário ou linha dedicada.
  if (role === 'primary') {
    const grant = getLifetimeCommunityGrantForGroup(groupId);
    if (grant) return createLifetimeCommunityGrantSubscription(grant);
  }

  const uri = String(secondaryMongoUri ?? env.TICO_SECONDARY_MONGO_URI ?? '').trim();
  const currentInstanceId = String(instanceId ?? env.TICO_INSTANCE_ID ?? '').trim();
  if (role !== 'secondary' || !uri || !currentInstanceId) return null;

  const subscription = await resolveRuntime(runtime)
    .getActiveCommunitySubscriptionForGroup(groupId, now);
  if (!subscription ||
      subscription.instanceId !== currentInstanceId ||
      !validDedicatedNumber(subscription.dedicatedNumber)) return null;
  return subscription;
}

/**
 * Adiciona apenas os grupos da assinatura comunitária vigente ao ciclo de
 * backup da instância secundária. Os grupos VIP permanentes do número principal
 * não são copiados para este mapa.
 */
async function addCommunityGroupsForBackup(eligibleGroups, {
  runtime,
  now = new Date(),
  instanceId,
  env = process.env,
} = {}) {
  const currentInstanceId = String(instanceId ?? env.TICO_INSTANCE_ID ?? '').trim();
  if (!(eligibleGroups instanceof Map) || !isSecondaryInstance(env) ||
      !hasSecondaryDatabase(env) || !currentInstanceId) return 0;

  const communities = await resolveRuntime(runtime).listActiveCommunitySubscriptions(now);
  let added = 0;
  for (const community of communities) {
    if (community.instanceId !== currentInstanceId ||
        community.status !== 'active' ||
        new Date(community.expiresAt) <= now ||
        !validDedicatedNumber(community.dedicatedNumber)) continue;

    for (const group of community.groups || []) {
      if (!group?.groupId || eligibleGroups.has(group.groupId)) continue;
      eligibleGroups.set(group.groupId, {
        groupId: group.groupId,
        groupName: group.groupName || group.groupId,
        ownerJid: community.ownerJid,
        ownerName: community.ownerName,
        plan: 'community',
        status: community.status,
        communityId: community.communityId,
        expiresAt: community.expiresAt,
      });
      added += 1;
    }
  }
  return added;
}

/**
 * Suporte prioritário é benefício da assinatura e pode ser usado pelo número
 * principal enquanto o telefone dedicado ainda aguarda aquisição.
 */
async function addCommunityGroupsForOwner(activeByGroup, {
  identityAliases = [],
  runtime,
  env = process.env,
} = {}) {
  if (!(activeByGroup instanceof Map) || !identityAliases.length) return 0;

  let added = 0;
  for (const grant of getLifetimeCommunityGrantsForOwner(identityAliases)) {
    if (activeByGroup.has(grant.groupId)) continue;
    activeByGroup.set(grant.groupId, {
      groupId: grant.groupId,
      groupName: grant.groupName,
      communityId: grant.grantId,
      plan: 'community',
      status: 'active',
      lifetimeGrant: true,
      ownerJid: grant.ownerJid,
    });
    added += 1;
  }

  if (!runtime && !hasSecondaryDatabase(env)) return added;

  const communities = await resolveRuntime(runtime)
    .listCommunitySubscriptionsForOwner({ aliases: identityAliases });
  for (const community of communities) {
    if (community.status !== 'active' || new Date(community.expiresAt) <= new Date()) continue;
    for (const group of community.groups || []) {
      if (!group?.groupId || activeByGroup.has(group.groupId)) continue;
      activeByGroup.set(group.groupId, {
        groupId: group.groupId,
        groupName: group.groupName || group.groupId,
        communityId: community.communityId,
        plan: 'community',
      });
      added += 1;
    }
  }
  return added;
}

module.exports = {
  validDedicatedNumber,
  isSecondaryInstance,
  hasSecondaryDatabase,
  getActiveCommunitySubscriptionForGroup,
  addCommunityGroupsForBackup,
  addCommunityGroupsForOwner,
};
