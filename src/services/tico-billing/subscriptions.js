'use strict';

const { validGroupId } = require('../tico-group-panel-access');
const { PLANS } = require('../../config/tico-billing-plans');
const { isIncludedVipGroup, getIncludedVipGroupsForOwner } = require('../../config/tico-vip-groups');
const { isInviteExpirationPast, findOwnerSubscriptions } = require('../../handlers/financeiro/cobranca/convites');
const { getCommunityRuntime, isCommunityDatabaseConfigured } = require('../../handlers/financeiro/cobranca/utilidades');

function isSubscriptionActive(subscription, now = new Date()) {
  return subscription?.status === 'active' && new Date(subscription.expiresAt) > now;
}

async function collectOwnerSubscriptions(models, identity, communityRuntimeOverride = null) {
  const groups = await findOwnerSubscriptions(models.Subscription, identity);
  const permanent = getIncludedVipGroupsForOwner(identity.aliases || []);
  let communities = [];
  let communityAvailable = false;
  let communityLookupFailed = false;
  if (isCommunityDatabaseConfigured(communityRuntimeOverride)) {
    try {
      communities = await (communityRuntimeOverride || getCommunityRuntime()).listCommunitySubscriptionsForOwner(identity);
      if (!Array.isArray(communities)) throw new Error('Invalid community lookup');
      communityAvailable = true;
    } catch {
      communityLookupFailed = true;
    }
  }
  return {
    groups: groups.filter(item => !isIncludedVipGroup(item.groupId)),
    permanent, communities, communityAvailable, communityLookupFailed,
  };
}

function renewalValues(selected, durationMonths, invite, now = new Date()) {
  const subscription = selected?.subscription;
  const plan = selected?.plan;
  if (!subscription || !PLANS[plan]?.monthly) throw new Error('Plano indisponível para renovação.');
  if (selected.type === 'community') {
    if (!['active', 'expired'].includes(subscription.status) || !subscription.communityId || !subscription.instanceId) {
      throw new Error('Comunidade indisponível para renovação.');
    }
    return { kind: 'community', purpose: 'renewal', plan: 'community', durationMonths,
      communityId: subscription.communityId, instanceId: subscription.instanceId };
  }
  if (!['basic', 'support'].includes(plan) || !['active', 'expired'].includes(subscription.status)
    || isIncludedVipGroup(subscription.groupId) || !subscription.groupId) throw new Error('Grupo indisponível para renovação.');
  const values = { kind: 'renewal', purpose: 'renewal', plan, durationMonths, groupId: subscription.groupId,
    groupName: subscription.groupName || null };
  if (isSubscriptionActive(subscription, now)) return values;
  if (!invite?.inviteCode || invite.groupId !== subscription.groupId || isInviteExpirationPast(invite.inviteExpiresAt, now)) {
    throw new Error('Convite atualizado do grupo original necessário para a reativação.');
  }
  return { ...values, kind: 'new', inviteCode: invite.inviteCode,
    inviteLink: invite.inviteLink, inviteExpiresAt: invite.inviteExpiresAt || null };
}

function transferValues(subscription, invite, now = new Date()) {
  if (!isSubscriptionActive(subscription, now) || !subscription.groupId
    || isIncludedVipGroup(subscription.groupId)) throw new Error('Somente assinaturas ativas podem ser transferidas.');
  if (!invite?.inviteCode || !invite.inviteLink || invite.groupId === subscription.groupId
    || (invite.groupId && isIncludedVipGroup(invite.groupId))) throw new Error('Destino de transferência inválido.');
  return { kind: 'transfer', plan: 'transfer', groupId: subscription.groupId, groupName: subscription.groupName || null,
    inviteCode: invite.inviteCode, inviteLink: invite.inviteLink,
    destinationGroupId: invite.groupId || null, destinationGroupName: invite.groupName || null };
}

async function verifyFreeTransferDestination(sock, community, sourceGroupId, inviteCode) {
  if (!community?.whatsappCommunityId || typeof sock?.groupGetInviteInfo !== 'function') throw new Error('Não foi possível confirmar a Comunidade do WhatsApp de destino.');
  const info = await sock.groupGetInviteInfo(inviteCode);
  const groupId = info?.id || info?.jid;
  if (!validGroupId(groupId) || groupId === sourceGroupId
      || isIncludedVipGroup(groupId) || (community.groups || []).some(group => group.groupId === groupId)) throw new Error('Destino de transferência inválido.');
  let metadata = info;
  if (!metadata?.linkedParent && typeof sock.groupMetadata === 'function') metadata = await sock.groupMetadata(groupId);
  if (!metadata || metadata.linkedParent !== community.whatsappCommunityId || metadata.isCommunity === true || (metadata.id && metadata.id !== groupId)) {
    throw new Error('O grupo de destino precisa pertencer à mesma Comunidade do WhatsApp.');
  }
  const parent = typeof sock.communityMetadata === 'function'
    ? await sock.communityMetadata(metadata.linkedParent).catch(() => null) : null;
  const confirmedParent = parent || (typeof sock.groupMetadata === 'function' ? await sock.groupMetadata(metadata.linkedParent).catch(() => null) : null);
  if (!confirmedParent || confirmedParent.isCommunity !== true || (confirmedParent.id && confirmedParent.id !== metadata.linkedParent)) {
    throw new Error('Não foi possível confirmar a Comunidade do WhatsApp de destino.');
  }
  return { groupId, groupName: metadata.subject || info.subject || null };
}

module.exports = { isSubscriptionActive, collectOwnerSubscriptions, renewalValues, transferValues, verifyFreeTransferDestination };
