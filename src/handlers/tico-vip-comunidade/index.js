'use strict';

const {
  TICO_VIP_COMUNIDADE,
  TICO_VIP_COMUNIDADE_COMMANDS,
} = require('../../config/tico-vip-comunidade');
const {
  getLifetimeCommunityGrantsForOwner,
  createLifetimeCommunityGrantSubscription,
} = require('../../config/tico-vip-comunidade-vitalicio');
const { resolveIdentityAliases, resolveMessageIdentity } = require('../../utils/identity');
const { normalizarJid } = require('../../utils/identity/jid');
const { unwrapMessageContent } = require('../../utils/messaging/message-content');
const { isAdmin, getGroupMetadataCached } = require('../grupo/helpers');
const defaultGroupManager = require('../../services/tico-vip-comunidade/gestao-grupos');

function createLifetimeGrantAwareGroupManager(manager) {
  return {
    ...manager,
    async listOwnedCommunitySubscriptions(identity) {
      const grants = getLifetimeCommunityGrantsForOwner(identity);
      if (!grants.length) return manager.listOwnedCommunitySubscriptions(identity);

      let subscriptions = [];
      if (String(process.env.TICO_SECONDARY_MONGO_URI || '').trim()) {
        try {
          subscriptions = await manager.listOwnedCommunitySubscriptions(identity);
        } catch (error) {
          console.warn('[Tico VIP Comunidade] Consulta de assinaturas pagas indisponível; mantendo a concessão vitalícia:', error?.message || error);
        }
      }
      return [
        ...subscriptions,
        ...grants.map(createLifetimeCommunityGrantSubscription),
      ];
    },
  };
}
const {
  COMMUNITY_ID_PATTERN,
  parseCommunityCommand,
  communityIsActive,
  formatDate,
  commandCard,
  send,
  ownerIdentity,
  findSubscription,
  ownershipSelectionMessage,
  reasonMessage,
  resolveOwnedSubscriptions,
  selectOwnedSubscription,
  handleOverview,
  handleListGroups,
} = require('./consultas');
async function handleAddGroup(sock, msg, jid, senderJid, alternateJids, identity, command, groupManager, dependencies) {
  if (!jid.endsWith('@g.us')) {
    await send(sock, jid, msg, 'VINCULAR GRUPO', [
      'Este comando precisa ser enviado dentro do grupo que deseja vincular.',
      'Exemplo: *' + command.prefix + 'comadd COM-XXXXXXXX*.',
      'O responsável pela assinatura também precisa ser administrador do grupo.',
    ], '📌');
    return true;
  }

  const isGroupAdmin = await dependencies.isAdmin(sock, jid, senderJid, alternateJids).catch(() => false);
  if (!isGroupAdmin) {
    await send(sock, jid, msg, 'SOMENTE ADMINISTRADORES', [
      'Somente um administrador do grupo, que também seja o responsável pela assinatura, pode vinculá-lo.',
    ], '🔒');
    return true;
  }

  const communityId = command.args[0] ? command.args[0].toUpperCase() : null;
  if (communityId && !COMMUNITY_ID_PATTERN.test(communityId)) {
    await send(sock, jid, msg, 'ID INVÁLIDO', ['Informe o ID no formato *COM-XXXXXXXX*.'], '⚠️');
    return true;
  }
  const selected = await selectOwnedSubscription(groupManager, identity, communityId, command.prefix, { activeOnly: true });
  if (!selected.subscription) {
    await send(sock, jid, msg, 'ASSINATURA NÃO SELECIONADA', selected.error, '⚠️');
    return true;
  }
  if (selected.subscription.lifetimeGrant) {
    const grantedGroup = selected.subscription.groups[0];
    const alreadyGranted = grantedGroup.groupId === jid;
    await send(sock, jid, msg, alreadyGranted ? 'ACESSO JÁ LIBERADO' : 'CONCESSÃO VITALÍCIA FIXA', [
      alreadyGranted
        ? 'Este grupo já possui Tico VIP Comunidade gratuito e vitalício.'
        : 'A concessão vitalícia disponível não pode ser transferida para este grupo.',
      'Grupo contemplado: *' + grantedGroup.groupName + '*.',
      'Ela utiliza o número principal e não permite adicionar outros grupos.',
    ], alreadyGranted ? '✅' : '🔒');
    return true;
  }

  let groupMetadata;
  try {
    groupMetadata = await dependencies.getGroupMetadata(sock, jid, true);
  } catch {
    await send(sock, jid, msg, 'NÃO FOI POSSÍVEL CONSULTAR O GRUPO', [
      'O Tico não conseguiu obter os dados atualizados do grupo.',
      'Tente novamente quando a conexão estiver estável.',
    ], '⚠️');
    return true;
  }

  const parentCommunityId = groupMetadata?.linkedParent;
  if (!parentCommunityId || groupMetadata?.isCommunity === true) {
    await send(sock, jid, msg, 'GRUPO FORA DE UMA COMUNIDADE', [
      'Este grupo não está vinculado a uma Comunidade do WhatsApp.',
      'Adicione-o primeiro à mesma Comunidade do WhatsApp que abrigará o outro grupo.',
      'Depois, repita *' + command.prefix + 'comadd ' + selected.subscription.communityId + '*.',
    ], '⚠️');
    return true;
  }

  let parentMetadata;
  try {
    parentMetadata = await dependencies.getCommunityMetadata(sock, parentCommunityId);
  } catch {
    parentMetadata = null;
  }
  if (!parentMetadata || parentMetadata.isCommunity !== true) {
    await send(sock, jid, msg, 'COMUNIDADE WHATSAPP NÃO CONFIRMADA', [
      'Não consegui confirmar que o grupo pertence a uma Comunidade do WhatsApp válida.',
      'Nenhuma alteração foi gravada.',
    ], '⚠️');
    return true;
  }

  const result = await groupManager.addCommunityGroup({
    communityId: selected.subscription.communityId,
    identity,
    groupId: jid,
    groupName: groupMetadata.subject || null,
    parentCommunityId,
    parentCommunityName: parentMetadata.subject || null,
  });
  if (!result.ok) {
    await send(sock, jid, msg, 'NÃO FOI POSSÍVEL VINCULAR', reasonMessage(
      result.reason, command.prefix, result.expectedCommunityId
    ), '⚠️');
    return true;
  }

  await send(sock, jid, msg, 'GRUPO VINCULADO', [
    '✅ *' + (groupMetadata.subject || jid) + '* foi vinculado à assinatura comunitária.',
    'Comunidade: *' + selected.subscription.communityId + '*.',
    'Grupos vinculados: *' + result.subscription.groups.length + '/' + TICO_VIP_COMUNIDADE.maxGroups + '*.',
    'Comunidade do WhatsApp: *' + (parentMetadata.subject || parentCommunityId) + '*.',
    'O número dedicado ainda será adquirido/configurado; os benefícios completos serão liberados na instância comunitária.',
  ], '✅');
  return true;
}

async function handleRemoveGroup(sock, msg, jid, senderJid, alternateJids, identity, command, groupManager, dependencies) {
  const isInGroup = jid.endsWith('@g.us');
  let communityId = null;
  let groupId = null;

  if (isInGroup) {
    communityId = command.args[0] ? command.args[0].toUpperCase() : null;
    groupId = jid;
    if (!await dependencies.isAdmin(sock, jid, senderJid, alternateJids).catch(() => false)) {
      await send(sock, jid, msg, 'SOMENTE ADMINISTRADORES', [
        'Somente administradores do grupo podem solicitar a desvinculação dentro dele.',
        'No privado, o responsável também pode remover pelo ID exibido em *' + command.prefix + 'comgrupos*.',
      ], '🔒');
      return true;
    }
  } else {
    communityId = command.args[0] ? command.args[0].toUpperCase() : null;
    groupId = command.args[1] || null;
    if (!communityId || !COMMUNITY_ID_PATTERN.test(communityId) || !groupId) {
      await send(sock, jid, msg, 'REMOVER GRUPO', [
        'No privado, informe o ID da comunidade e o JID do grupo.',
        'Exemplo: *' + command.prefix + 'comrem COM-XXXXXXXX 120363000000000001@g.us*.',
        'Consulte os identificadores com *' + command.prefix + 'comgrupos*.',
      ], '📌');
      return true;
    }
  }

  if (communityId && !COMMUNITY_ID_PATTERN.test(communityId)) {
    await send(sock, jid, msg, 'ID INVÁLIDO', ['Informe o ID no formato *COM-XXXXXXXX*.'], '⚠️');
    return true;
  }

  const subscriptions = await resolveOwnedSubscriptions(groupManager, identity);
  const selected = findSubscription(subscriptions, communityId);
  if (!selected) {
    const selection = await selectOwnedSubscription(groupManager, identity, communityId, command.prefix);
    await send(sock, jid, msg, 'COMUNIDADE NÃO ENCONTRADA', selection.error || ownershipSelectionMessage(command.prefix), '⚠️');
    return true;
  }
  if (selected.lifetimeGrant) {
    await send(sock, jid, msg, 'CONCESSÃO VITALÍCIA FIXA', [
      'O acesso do grupo *' + selected.groups[0].groupName + '* é permanente.',
      'Ele não é uma assinatura removível ou transferível pelo comando.',
    ], '🔒');
    return true;
  }

  const result = await groupManager.removeCommunityGroup({
    communityId: selected.communityId,
    identity,
    groupId,
  });
  if (!result.ok) {
    await send(sock, jid, msg, 'NÃO FOI POSSÍVEL REMOVER', reasonMessage(result.reason, command.prefix), '⚠️');
    return true;
  }

  await send(sock, jid, msg, 'GRUPO DESVINCULADO', [
    '✅ O grupo *' + groupId + '* foi removido da assinatura comunitária.',
    'Grupos restantes: *' + result.subscription.groups.length + '/' + TICO_VIP_COMUNIDADE.maxGroups + '*.',
    result.subscription.groups.length
      ? 'O grupo deixa de receber os benefícios desta assinatura.'
      : 'Não restou nenhum grupo vinculado; a Comunidade do WhatsApp anterior foi desvinculada.',
  ], '✅');

  if (String(process.env.TICO_INSTANCE_ROLE || 'primary').trim().toLowerCase() === 'secondary' &&
      typeof sock.groupLeave === 'function') {
    await sock.groupLeave(groupId).catch(error => {
      console.warn('[Tico VIP Comunidade] Grupo desvinculado, mas o WhatsApp não confirmou a saída:', error?.message || error);
    });
  }
  return true;
}

async function handleCommunityMessage(sock, msg, options = {}, overrides = {}) {
  const {
    jid,
    caption,
    senderJid,
    alternateJids = [],
    isPrivate = false,
    prefixes,
    instanceId = process.env.TICO_INSTANCE_ID || null,
  } = options;
  const normalizedJid = normalizarJid(jid) || jid;
  const content = unwrapMessageContent(msg?.message);
  const messageText = String(caption || '').trim() || content?.conversation ||
    content?.extendedTextMessage?.text || content?.imageMessage?.caption ||
    content?.videoMessage?.caption || content?.documentMessage?.caption || '';
  const command = parseCommunityCommand(messageText, prefixes);
  if (!command) return false;

  const messageIdentity = msg?.key
    ? await (overrides.resolveMessageIdentity || resolveMessageIdentity)(msg).catch(() => null)
    : null;
  const sourceJid = messageIdentity?.senderJid || senderJid || (isPrivate ? normalizedJid : null);
  const resolvedAliases = messageIdentity
    ? [...new Set([
      messageIdentity.senderJid,
      messageIdentity.canonicalUserId,
      ...(messageIdentity.verifiedIdentityMappings || []).flatMap(mapping => [mapping.lid, mapping.pn]),
    ].filter(value => typeof value === 'string' && value.includes('@')))]
    : sourceJid
      ? await (overrides.resolveIdentityAliases || resolveIdentityAliases)([sourceJid], { verifiedOnly: true })
      : [];
  const identity = ownerIdentity(resolvedAliases);
  const groupManager = createLifetimeGrantAwareGroupManager(
    overrides.groupManager || defaultGroupManager
  );
  const dependencies = {
    isAdmin: overrides.isAdmin || isAdmin,
    getGroupMetadata: overrides.getGroupMetadata || getGroupMetadataCached,
    getCommunityMetadata: overrides.getCommunityMetadata || (async (sock, communityJid) => {
      if (typeof sock.communityMetadata === 'function') {
        return sock.communityMetadata(communityJid);
      }
      return getGroupMetadataCached(sock, communityJid, true);
    }),
  };

  if (Object.values(TICO_VIP_COMUNIDADE_COMMANDS.messages).includes(command.name)) {
    return require('./mensagens').handleScheduledMessageCommand(sock, msg, command, {
      jid: normalizedJid,
      senderJid: sourceJid,
      alternateJids,
      identity,
      instanceId,
      role: overrides.role || process.env.TICO_INSTANCE_ROLE || 'primary',
      isAdmin: dependencies.isAdmin,
      manager: overrides.scheduledMessageManager,
    });
  }

  if (command.name === TICO_VIP_COMUNIDADE_COMMANDS.community.limits) {
    const lifetimeGrants = getLifetimeCommunityGrantsForOwner(identity);
    const lines = lifetimeGrants.length
      ? [
        'Sua concessão é *gratuita e vitalícia*.',
        ...lifetimeGrants.map(grant => 'Grupo incluído: *' + grant.groupName + '*.'),
        'O benefício usa o número principal do Tico.',
        'Não exige assinatura, renovação ou número dedicado.',
        'A concessão é fixa e não inclui outros grupos ou transferência.',
      ]
      : [
        'Uma assinatura cobre até *2 grupos*.',
        'Os grupos precisam estar ligados à *mesma Comunidade do WhatsApp*.',
        'Apenas o responsável pela assinatura pode vincular ou remover grupos.',
        'Para vincular, o responsável também precisa ser administrador do grupo.',
        'Um grupo não pode pertencer a duas assinaturas comunitárias.',
        'O número dedicado ainda não foi adquirido; ele é necessário para assinaturas comunitárias pagas.',
      ];
    await send(sock, jid, msg, 'REGRAS DO TICO VIP COMUNIDADE', lines, '📏');
    return true;
  }

  if (command.name === TICO_VIP_COMUNIDADE_COMMANDS.community.addGroup) {
    return handleAddGroup(
      sock, msg, jid, senderJid, alternateJids, identity, command, groupManager, dependencies
    );
  }
  if (command.name === TICO_VIP_COMUNIDADE_COMMANDS.community.removeGroup) {
    return handleRemoveGroup(
      sock, msg, jid, senderJid, alternateJids, identity, command, groupManager, dependencies
    );
  }
  if (command.name === TICO_VIP_COMUNIDADE_COMMANDS.community.groups) {
    return handleListGroups(sock, msg, jid, identity, { ...command, isPrivate }, groupManager);
  }
  if ([
    TICO_VIP_COMUNIDADE_COMMANDS.community.overview,
    TICO_VIP_COMUNIDADE_COMMANDS.community.panel,
    TICO_VIP_COMUNIDADE_COMMANDS.community.status,
  ].includes(command.name)) {
    return handleOverview(sock, msg, jid, identity, { ...command, isPrivate }, groupManager);
  }
  if (command.name === TICO_VIP_COMUNIDADE_COMMANDS.community.support) {
    await send(sock, jid, msg, 'SUPORTE DA COMUNIDADE', [
      'O suporte prioritário é herdado do Tico VIP.',
      'Envie sua solicitação com *' + command.prefix + 'suportevip <mensagem>* no privado do Tico.',
    ], '🛟');
    return true;
  }

  return require('./personalizacao').handleCommunityProfileCommand(sock, msg, command, {
    jid,
    isPrivate,
    senderJid: sourceJid,
    alternateJids,
    identity,
    instanceId,
  }, overrides);
}

module.exports = {
  parseCommunityCommand,
  communityIsActive,
  formatDate,
  commandCard,
  handleCommunityMessage,
  _helpers: {
    findSubscription,
    reasonMessage,
    handleOverview,
    handleListGroups,
    handleAddGroup,
    handleRemoveGroup,
  },
};
