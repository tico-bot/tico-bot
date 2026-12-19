'use strict';

const {
  TICO_VIP_COMUNIDADE,
  TICO_VIP_COMUNIDADE_COMMANDS,
} = require('../../config/tico-vip-comunidade');
const COMMUNITY_COMMANDS = new Set([
  TICO_VIP_COMUNIDADE_COMMANDS.community.overview,
  TICO_VIP_COMUNIDADE_COMMANDS.community.groups,
  TICO_VIP_COMUNIDADE_COMMANDS.community.addGroup,
  TICO_VIP_COMUNIDADE_COMMANDS.community.removeGroup,
  TICO_VIP_COMUNIDADE_COMMANDS.community.limits,
  TICO_VIP_COMUNIDADE_COMMANDS.community.panel,
  TICO_VIP_COMUNIDADE_COMMANDS.community.status,
  TICO_VIP_COMUNIDADE_COMMANDS.community.support,
  TICO_VIP_COMUNIDADE_COMMANDS.community.registerNumber,
  TICO_VIP_COMUNIDADE_COMMANDS.bot.config,
  TICO_VIP_COMUNIDADE_COMMANDS.bot.name,
  TICO_VIP_COMUNIDADE_COMMANDS.bot.photo,
  ...Object.values(TICO_VIP_COMUNIDADE_COMMANDS.messages),
]);

const COMMUNITY_ID_PATTERN = /^COM-[A-F0-9]{8}$/i;

function parseCommunityCommand(caption, prefixes = ['!', '.', '/', ',', '#']) {
  const text = String(caption || '').trim();
  for (const prefix of prefixes) {
    if (typeof prefix !== 'string' || !prefix || !text.startsWith(prefix)) continue;
    const body = text.slice(prefix.length).trim();
    const match = body.match(/^([\p{L}\p{N}_-]+)(?:\s+([\s\S]*))?$/u);
    if (!match) return null;
    const name = match[1].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!COMMUNITY_COMMANDS.has(name)) return null;
    return {
      prefix,
      name,
      args: String(match[2] || '').trim().split(/\s+/u).filter(Boolean),
    };
  }
  return null;
}

function communityIsActive(subscription, now = new Date()) {
  if (subscription?.lifetimeGrant === true) return true;
  return Boolean(
    subscription?.status === 'active' &&
    new Date(subscription.expiresAt).getTime() > now.getTime()
  );
}

function formatDate(value) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleDateString('pt-BR')
    : 'Não definido';
}

function commandCard(title, lines, icon = '💎') {
  return [
    '┏━━ ⋆｡°✦°｡⋆ ━━┓',
    '┋✦ ' + icon + ' ' + title + ' ✦',
    '┗━━ ⋆｡°✦°｡⋆ ━━┛',
    ...lines.map(line => line ? '┋• ' + line : ''),
    '┗━━ ⋆｡°✦°｡⋆ ━━┛',
  ].filter(Boolean).join('\n');
}

async function send(sock, jid, msg, title, lines, icon = '💎') {
  await sock.sendMessage(jid, { text: commandCard(title, lines, icon) }, { quoted: msg });
}

function ownerIdentity(aliases) {
  return { aliases: [...new Set(aliases || [])] };
}

function findSubscription(subscriptions, communityId, { activeOnly = false } = {}) {
  const rows = Array.isArray(subscriptions) ? subscriptions : [];
  const candidates = communityId
    ? rows.filter(item => item.communityId === communityId.toUpperCase())
    : rows;
  const available = activeOnly
    ? candidates.filter(item => communityIsActive(item))
    : candidates;
  if (communityId) return available[0] || null;
  return available.length === 1 ? available[0] : null;
}

function ownershipSelectionMessage(prefix, activeOnly = false) {
  return [
    activeOnly
      ? 'Não encontrei uma assinatura comunitária ativa vinculada à sua identidade.'
      : 'Não encontrei uma assinatura comunitária vinculada à sua identidade.',
    'Consulte seus acessos com *' + prefix + 'comunidade*.',
    'Para contratar, use *' + prefix + 'pagamento comunidade* no privado do Tico.',
  ];
}

function reasonMessage(reason, prefix, expectedCommunityId = null) {
  const messages = {
    IDENTITY_REQUIRED: 'Não consegui confirmar a identidade do responsável. Envie o comando usando o número vinculado à assinatura.',
    NOT_OWNER: 'Este ID comunitário não pertence à sua conta.',
    SUBSCRIPTION_NOT_FOUND: 'Não encontrei uma assinatura com esse ID vinculada à sua conta.',
    ASSINATURA_INATIVA: 'A assinatura comunitária está vencida ou inativa. Renove antes de alterar os grupos.',
    GRUPO_INVALIDO: 'O grupo ou a Comunidade do WhatsApp informada não possui um identificador válido.',
    GRUPO_JA_VINCULADO: 'Este grupo já está vinculado a essa comunidade.',
    LIMITE_DE_GRUPOS_ATINGIDO: 'O limite de dois grupos já foi atingido.',
    GROUP_ALREADY_LINKED: 'Este grupo já pertence a outra assinatura Tico VIP Comunidade.',
    DIFFERENT_WHATSAPP_COMMUNITY: 'Este grupo pertence a outra Comunidade do WhatsApp. Os grupos da assinatura precisam estar na mesma comunidade.',
    GRUPO_NAO_VINCULADO: 'Este grupo não está vinculado à assinatura informada.',
    CONCURRENT_UPDATE: 'Outra alteração foi realizada ao mesmo tempo. Consulte os grupos e tente novamente.',
  };
  const lines = [messages[reason] || 'Não foi possível concluir a operação comunitária.'];
  if (reason === 'DIFFERENT_WHATSAPP_COMMUNITY' && expectedCommunityId) {
    lines.push('Comunidade do WhatsApp já vinculada: *' + expectedCommunityId + '*.');
  }
  lines.push('Consulte as regras com *' + prefix + 'comlimites*.');
  return lines;
}

async function resolveOwnedSubscriptions(groupManager, identity) {
  return groupManager.listOwnedCommunitySubscriptions(identity);
}

async function selectOwnedSubscription(groupManager, identity, communityId, prefix, { activeOnly = false } = {}) {
  const subscriptions = await resolveOwnedSubscriptions(groupManager, identity);
  const selected = findSubscription(subscriptions, communityId, { activeOnly });
  if (selected) return { subscription: selected, subscriptions };

  if (!communityId && subscriptions.length > 1) {
    return {
      subscriptions,
      error: [
        'Sua conta possui mais de uma assinatura comunitária.',
        'Informe o ID para escolher a assinatura.',
        'Exemplo: *' + prefix + 'comgrupos COM-XXXXXXXX*.',
      ],
    };
  }
  return {
    subscriptions,
    error: ownershipSelectionMessage(prefix, activeOnly),
  };
}

async function handleOverview(sock, msg, jid, identity, command, groupManager) {
  if (!command.isPrivate) {
    await send(sock, jid, msg, 'GESTÃO DA COMUNIDADE', [
      'Este painel deve ser consultado no privado do Tico.',
      'Use *' + command.prefix + 'comunidade* no privado.',
    ], '🔒');
    return true;
  }

  const subscriptions = await resolveOwnedSubscriptions(groupManager, identity);
  if (!subscriptions.length) {
    await send(sock, jid, msg, 'NENHUMA COMUNIDADE VINCULADA', ownershipSelectionMessage(command.prefix), '📭');
    return true;
  }

  const lines = [];
  for (const subscription of subscriptions) {
    const active = communityIsActive(subscription);
    lines.push(
      '*TICO VIP COMUNIDADE*',
      'ID: *' + subscription.communityId + '*',
      'Status: *' + (subscription.lifetimeGrant ? 'Ativa — vitalícia' : active ? 'Ativa' : 'Vencida/inativa') + '*',
      'Vencimento: *' + (subscription.lifetimeGrant ? 'Vitalício' : formatDate(subscription.expiresAt)) + '*',
      'Grupos vinculados: *' + (subscription.groups || []).length + '/' + TICO_VIP_COMUNIDADE.maxGroups + '*',
      ...(subscription.lifetimeGrant ? ['Grupo contemplado: *' + (subscription.groups[0]?.groupName || 'Grupo autorizado') + '*'] : []),
      'Comunidade WhatsApp: *' + (subscription.lifetimeGrant ? 'Concessão individual do grupo' : subscription.whatsappCommunityName || subscription.whatsappCommunityId || 'Ainda não definida') + '*',
      'Número dedicado: *' + (subscription.lifetimeGrant ? 'Não necessário — usa o número principal' : subscription.dedicatedNumber ? 'Cadastrado' : 'Aguardando aquisição/configuração') + '*',
      'Gerenciar grupos: *' + command.prefix + 'comgrupos ' + subscription.communityId + '*',
      ...(subscription.lifetimeGrant ? ['A concessão é fixa e não depende de pagamento ou renovação.'] : ['Personalizar o bot: *' + command.prefix + 'botconfig ' + subscription.communityId + '*']),
      '────────────────────────',
    );
  }
  await send(sock, jid, msg, 'SUAS COMUNIDADES', lines, '💎');
  return true;
}

async function handleListGroups(sock, msg, jid, identity, command, groupManager) {
  if (!command.isPrivate) {
    await send(sock, jid, msg, 'CONSULTA NO PRIVADO', [
      'Para consultar todas as comunidades e grupos vinculados, envie *' +
        command.prefix + 'comgrupos* no privado do Tico.',
    ], '🔒');
    return true;
  }

  const communityId = command.args[0] ? command.args[0].toUpperCase() : null;
  if (communityId && !COMMUNITY_ID_PATTERN.test(communityId)) {
    await send(sock, jid, msg, 'ID INVÁLIDO', [
      'O formato correto é *COM-XXXXXXXX*.',
    ], '⚠️');
    return true;
  }

  const subscriptions = await resolveOwnedSubscriptions(groupManager, identity);
  const rows = communityId
    ? subscriptions.filter(item => item.communityId === communityId)
    : subscriptions;
  if (!rows.length) {
    await send(sock, jid, msg, 'COMUNIDADE NÃO ENCONTRADA', [
      'Não encontrei uma comunidade vinculada à sua identidade com esse ID.',
      'Consulte *' + command.prefix + 'comunidade*.',
    ], '⚠️');
    return true;
  }

  const lines = [];
  for (const subscription of rows) {
    lines.push(
      'COMUNIDADE: *' + subscription.communityId + '*',
      'WhatsApp: *' + (subscription.whatsappCommunityName || subscription.whatsappCommunityId || 'Não definida') + '*',
    );
    const groups = Array.isArray(subscription.groups) ? subscription.groups : [];
    if (!groups.length) {
      lines.push('Ainda não há grupos vinculados.');
    } else {
      for (const [index, group] of groups.entries()) {
        lines.push(
          (index + 1) + '. *' + (group.groupName || 'Grupo sem nome') + '*',
          'ID: ' + group.groupId,
          'Vinculado em: ' + (subscription.lifetimeGrant ? 'Concessão vitalícia' : formatDate(group.linkedAt)),
        );
      }
    }
    lines.push('Limite: *' + groups.length + '/' + TICO_VIP_COMUNIDADE.maxGroups + '*');
    lines.push('────────────────────────');
  }
  if (rows.some(item => item.lifetimeGrant)) {
    lines.push(
      'A concessão vitalícia cobre somente o grupo indicado e permanece fixa.',
      'Não é necessário vincular outro grupo nem cadastrar número dedicado.',
    );
  } else {
    lines.push(
      'Para vincular um grupo, envie *' + command.prefix + 'comadd ID_DA_COMUNIDADE* dentro do grupo.',
      'Para remover pelo privado: *' + command.prefix + 'comrem ID_DA_COMUNIDADE ID_DO_GRUPO*.',
    );
  }
  await send(sock, jid, msg, 'GRUPOS VINCULADOS', lines, '👥');
  return true;
}


module.exports = {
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
};