'use strict';

const OWNER_JID = '5565993354137@s.whatsapp.net';

const TICO_VIP_COMUNIDADE_LIFETIME_GRANTS = Object.freeze([
  Object.freeze({
    grantId: 'COM-FFFF0002',
    instanceId: 'community-lifetime-resenha-obscura-2',
    groupId: '120363431760137347@g.us',
    groupName: 'Resenha Obscura 2',
    ownerJid: OWNER_JID,
  }),
  Object.freeze({
    grantId: 'COM-FFFF0003',
    instanceId: 'community-lifetime-resenha-obscura-3',
    groupId: '120363413321662016@g.us',
    groupName: 'Resenha Obscura 3',
    ownerJid: OWNER_JID,
  }),
]);

function getLifetimeCommunityGrantForGroup(groupId) {
  return TICO_VIP_COMUNIDADE_LIFETIME_GRANTS.find(grant => grant.groupId === groupId) || null;
}

function normalizeIdentityValues(identity) {
  const values = Array.isArray(identity)
    ? identity
    : [...(Array.isArray(identity?.aliases) ? identity.aliases : []), identity?.ownerJid];
  return [...new Set(values
    .filter(value => typeof value === 'string')
    .map(value => value.trim().toLowerCase())
    .filter(Boolean))];
}

function isLifetimeCommunityGrantOwner(identity, grant) {
  if (!grant?.ownerJid) return false;
  return normalizeIdentityValues(identity).includes(grant.ownerJid.toLowerCase());
}

function getLifetimeCommunityGrantsForOwner(identity) {
  return TICO_VIP_COMUNIDADE_LIFETIME_GRANTS
    .filter(grant => isLifetimeCommunityGrantOwner(identity, grant));
}

function createLifetimeCommunityGrantSubscription(grant) {
  if (!grant) return null;
  return {
    communityId: grant.grantId,
    instanceId: grant.instanceId,
    ownerJid: grant.ownerJid,
    ownerAliases: [grant.ownerJid],
    status: 'active',
    expiresAt: null,
    dedicatedNumber: null,
    lifetimeGrant: true,
    groups: [{
      groupId: grant.groupId,
      groupName: grant.groupName,
      linkedAt: null,
    }],
  };
}

module.exports = {
  TICO_VIP_COMUNIDADE_LIFETIME_GRANTS,
  getLifetimeCommunityGrantForGroup,
  getLifetimeCommunityGrantsForOwner,
  isLifetimeCommunityGrantOwner,
  createLifetimeCommunityGrantSubscription,
};
