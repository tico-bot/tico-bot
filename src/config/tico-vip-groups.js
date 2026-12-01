'use strict';

const OWNER_JID = '5565993354137@s.whatsapp.net';

// Grupos próprios do responsável pelo Tico, incluídos permanentemente no VIP.
const TICO_VIP_INCLUDED_GROUPS = Object.freeze([
  Object.freeze({
    groupId: '120363409568918044@g.us',
    name: 'Resenha Obscura',
    ownerJid: OWNER_JID,
  }),
  Object.freeze({
    groupId: '120363431760137347@g.us',
    name: 'Resenha Obscura 2',
    ownerJid: OWNER_JID,
  }),
]);

function isIncludedVipGroup(groupId) {
  return TICO_VIP_INCLUDED_GROUPS.some(group => group.groupId === groupId);
}

function getIncludedVipGroupsForOwner(ownerJids = []) {
  const identities = new Set(
    (Array.isArray(ownerJids) ? ownerJids : [ownerJids])
      .filter(value => typeof value === 'string')
      .map(value => value.trim().toLowerCase())
  );
  return TICO_VIP_INCLUDED_GROUPS.filter(group => identities.has(group.ownerJid));
}

module.exports = {
  TICO_VIP_INCLUDED_GROUPS,
  isIncludedVipGroup,
  getIncludedVipGroupsForOwner,
};
