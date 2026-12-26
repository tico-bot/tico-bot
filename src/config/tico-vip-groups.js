'use strict';

const OWNER_JID = '5565993354137@s.whatsapp.net';

// Grupos com acesso permanente ao Tico VIP, sem mensalidade nem vencimento.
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
  Object.freeze({
    groupId: '120363431499204883@g.us',
    name: 'Eitcha',
    ownerJid: OWNER_JID,
  }),
  Object.freeze({
    groupId: '120363428035975980@g.us',
    name: "୭ ˚🎄🎅. ᵎᵎ𝐋𝐈𝐕𝐈𝐄𝐒'𝐠𝐞𝐫𝐚𝐥🍂🌟",
    ownerJid: OWNER_JID,
  }),
  Object.freeze({
    groupId: '120363412598798040@g.us',
    name: "Chat'da resenha 💯💯",
    ownerJid: OWNER_JID,
  }),
  Object.freeze({
    groupId: '120363412361310676@g.us',
    name: '𝐔𝐍𝐈𝐀̃𝐎 𝐃𝐎𝐒 𝟕',
    ownerJid: OWNER_JID,
  }),
  Object.freeze({
    groupId: '120363414994479898@g.us',
    name: 'suruba goletiva',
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
