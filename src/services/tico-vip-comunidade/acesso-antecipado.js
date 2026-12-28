'use strict';

const { normalizarJidUsuario } = require('../../utils/identity/jid');
const {
  TICO_VIP_COMUNIDADE_LIFETIME_GRANTS,
} = require('../../config/tico-vip-comunidade-vitalicio');

function isActiveSubscription(subscription, now = new Date()) {
  const expiresAt = new Date(subscription?.expiresAt);
  return Boolean(
    subscription?.status === 'active' &&
    Number.isFinite(expiresAt.getTime()) &&
    expiresAt > now
  );
}

function addRecipient(recipients, identityIndex, subscription, source, now) {
  if (!isActiveSubscription(subscription, now)) return;
  if (source === 'traditional' && subscription.plan !== 'support') return;

  const jid = normalizarJidUsuario(subscription.ownerJid);
  if (!jid) return;
  const identityKeys = [...new Set([
    subscription.ownerJid,
    ...(Array.isArray(subscription.ownerAliases) ? subscription.ownerAliases : []),
  ].map(normalizarJidUsuario).filter(Boolean))];
  if (!identityKeys.length) return;

  const current = identityKeys.map(key => identityIndex.get(key)).find(Boolean) || {
    jid,
    name: subscription.ownerName || 'Cliente VIP',
    sources: new Set(),
    groupIds: new Set(),
    communityIds: new Set(),
  };
  if (jid.endsWith('@s.whatsapp.net') && current.jid.endsWith('@lid')) current.jid = jid;
  current.name ||= subscription.ownerName || 'Cliente VIP';
  current.sources.add(source);
  for (const key of identityKeys) identityIndex.set(key, current);
  recipients.add(current);

  for (const group of subscription.groups || []) {
    if (group?.groupId) current.groupIds.add(group.groupId);
  }
  if (subscription.groupId) current.groupIds.add(subscription.groupId);
  if (subscription.communityId) current.communityIds.add(subscription.communityId);
}

async function resolveRows(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

async function listEarlyAccessRecipients({
  subscriptionModel,
  communityRuntime,
  now = new Date(),
  lifetimeGrants = TICO_VIP_COMUNIDADE_LIFETIME_GRANTS,
} = {}) {
  const recipients = new Set();
  const identityIndex = new Map();
  const errors = [];

  if (subscriptionModel && typeof subscriptionModel.find === 'function') {
    try {
      const rows = await resolveRows(subscriptionModel.find({
        plan: 'support',
        status: 'active',
        expiresAt: { $gt: now },
      }));
      for (const subscription of Array.isArray(rows) ? rows : []) {
        addRecipient(recipients, identityIndex, subscription, 'traditional', now);
      }
    } catch (error) {
      errors.push({ source: 'traditional', error });
    }
  }

  if (communityRuntime && typeof communityRuntime.listAllCommunitySubscriptions === 'function') {
    try {
      const rows = await communityRuntime.listAllCommunitySubscriptions();
      for (const subscription of Array.isArray(rows) ? rows : []) {
        addRecipient(recipients, identityIndex, subscription, 'community', now);
      }
    } catch (error) {
      errors.push({ source: 'community', error });
    }
  }

  for (const grant of lifetimeGrants) {
    addRecipient(recipients, identityIndex, {
      ownerJid: grant.ownerJid,
      ownerName: 'Responsável por ' + grant.groupName,
      status: 'active',
      expiresAt: new Date('9999-12-31T23:59:59.999Z'),
      communityId: grant.grantId,
      groups: [{ groupId: grant.groupId }],
    }, 'community', now);
  }

  return {
    recipients: [...recipients].map(item => ({
      jid: item.jid,
      name: item.name,
      sources: [...item.sources],
      groupIds: [...item.groupIds],
      communityIds: [...item.communityIds],
    })),
    errors,
  };
}

module.exports = {
  isActiveSubscription,
  listEarlyAccessRecipients,
};
