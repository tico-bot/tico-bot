'use strict';

const { normalizarJid, sameWhatsAppIdentity } = require('../../../utils/identity/identity');
const { TZ } = require('../../../utils/config/tempo');
const { isIncludedVipGroup, getIncludedVipGroupsForOwner } = require('../../../config/tico-vip-groups');

const { PLANS } = require('./config');
const {
  formatMoney,
  formatMonthDuration,
  newRequestId,
  getCommunityRuntime,
  isCommunityDatabaseConfigured,
  getOwnerQuery,
  paymentStatusLabel,
} = require('./utilidades');
const { extractGroupInviteCode, findOwnerSubscriptions } = require('./convites');
const { sendText, sendBillingCard, buildIncludedVipNotice } = require('./mensagens');
const { createPayment } = require('./pagamento');
const { collectOwnerSubscriptions, isSubscriptionActive, transferValues, verifyFreeTransferDestination } = require('../../../services/tico-billing/subscriptions');

async function handlePaymentStatus(sock, msg, jid, identity, models, command) {
  const id = String(command.args[0] || '').toUpperCase();
  const query = { ...getOwnerQuery(identity), ...(id ? { requestId: id } : {}) };
  const result = await models.Payment.find(query);
  const rows = (Array.isArray(result) ? result : [])
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)).slice(0, 10);
  if (!rows.length) {
    await sendBillingCard(sock, jid, 'SEUS PAGAMENTOS', [
      'Ainda não há pedidos de pagamento registrados para esta conta.',
      'Para começar, consulte os planos com */planos*.',
    ], msg, '📋');
    return;
  }
  const lines = [];
  for (const payment of rows) {
    lines.push(
      '🧾 *' + payment.requestId + '*',
      '📦 ' + PLANS[payment.plan].label + ' — ' + (payment.freeTransfer === true ? 'GRATUITA — benefício semanal' : formatMoney(payment.amountCents)),
      '📍 Status: *' + paymentStatusLabel(payment.status, payment.fulfillmentStatus, payment.plan, payment.fulfillmentBlocked, payment.freeTransfer) + '*',
      ...(payment.durationMonths ? ['📅 Duração: ' + formatMonthDuration(payment.durationMonths)] : []),
      ...(payment.plan === 'community' ? ['🆔 Comunidade: ' + payment.communityId] : []),
      '📅 Solicitação: ' + new Date(payment.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: TZ }),
      '',
      '────────────────────────'
    );
  }
  lines.pop();
  if (!id) lines.push('', 'Para consultar uma solicitação específica, use */statuspagamento CODIGO*.');
  await sendBillingCard(sock, jid, 'HISTÓRICO DE PAGAMENTOS', lines, msg, '📋');
}

async function handleMySubscriptions(sock, msg, jid, identity, models, command = {}, communityRuntimeOverride = null) {
  const prefix = command.prefix || '/';
  const owned = await collectOwnerSubscriptions(models, identity, communityRuntimeOverride);
  const subscriptions = owned.groups;
  const includedGroups = owned.permanent;
  const communitySubscriptions = owned.communities;
  const communityLookupFailed = owned.communityLookupFailed;
  if (!subscriptions.length && !includedGroups.length && !communitySubscriptions.length) {
    await sendBillingCard(sock, jid, 'SUAS MENSALIDADES', [
      'Não encontrei mensalidades vinculadas a esta conta.',
      'Conheça os planos com *' + prefix + 'planos*.',
    ], msg, '📅');
    return;
  }
  subscriptions.sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt));
  const lines = [];
  for (const sub of subscriptions) {
    const isActive = sub.status === 'active' && new Date(sub.expiresAt) > new Date();
    lines.push(
      '👥 *' + (sub.groupName || sub.groupId) + '*',
      '🆔 ID: ' + sub.groupId,
      '🔎 Para obter o ID do grupo, use *' + prefix + 'idgrupo* dentro dele.',
      '📦 Plano contratado: *' + PLANS[sub.plan].label + '*',
      '💰 Mensalidade: *' + formatMoney(sub.amountCents) + '*',
      '📆 Vencimento: *' + new Date(sub.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) + '*',
      '📍 Status: *' + (isActive ? 'Ativa' : 'Vencida') + '*',
      '🔁 Renovar: *' + prefix + 'renovar ' + sub.groupId + '*',
      '',
      '────────────────────────'
    );
  }
  lines.pop();
  for (const community of communitySubscriptions) {
    lines.push(
      '💎 *Tico VIP Comunidade*',
      '🆔 Comunidade: ' + community.communityId,
      '📦 Plano: *R$ ' + (Number(community.amountCents || 0) / 100).toFixed(2).replace('.', ',') + ' / mês*',
      '👥 Grupos vinculados: *' + (community.groups || []).length + '/2*',
      '📅 Vencimento: *' + (community.expiresAt ? new Date(community.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) : 'Não definido') + '*',
      '📍 Status: *' + (community.status === 'active' && new Date(community.expiresAt) > new Date() ? 'Ativa' : 'Vencida') + '*',
      '🔁 Renovar: *' + prefix + 'renovar ' + community.communityId + '*',
      '',
      '────────────────────────'
    );
  }
  if (communityLookupFailed) {
    lines.push(
      '⚠️ Não foi possível consultar as assinaturas comunitárias neste momento.',
      'As mensalidades dos grupos tradicionais foram listadas normalmente.',
      '',
    );
  }
  for (const group of includedGroups) {
    lines.push(
      '👥 *' + group.name + '*',
      '🆔 ID: ' + group.groupId,
      '👑 *Tico VIP permanente*',
      '✅ Sem mensalidade, renovação ou vencimento.',
      '',
      '────────────────────────'
    );
  }
  lines.pop();
  if (subscriptions.length || communitySubscriptions.length) {
    lines.push(
      '',
      '🔁 *RENOVAÇÃO DE QUALQUER PLANO*',
      'Use *' + prefix + 'renovar* para renovar por 1 mês ou informe a duração desejada.',
      'Exemplos: *' + prefix + 'renovar 60d*, *' + prefix + 'renovar 3m* ou *' + prefix + 'renovar 1a*.',
      'Quando possuir mais de uma assinatura, informe também o ID após a duração.'
    );
  }
  if (!subscriptions.length && !communitySubscriptions.length && includedGroups.length) {
    lines.push('', '✅ Acesso permanente nos grupos incluídos, sem renovação.');
  }
  lines.push('', 'Consulte os recursos e comandos com *' + prefix + 'menuvip*.');
  const hasOnlyPermanentAccess = includedGroups.length &&
    !subscriptions.length && !communitySubscriptions.length;
  const title = hasOnlyPermanentAccess
    ? 'SEUS ACESSOS VIP'
    : 'SEUS ACESSOS E MENSALIDADES';
  await sendBillingCard(sock, jid, title, lines, msg, '📅');
}

async function handleTransferRequest(sock, msg, jid, identity, models, command, communityRuntimeOverride = null, communityGroupManagerOverride = null) {
  const prefix = command.prefix || '/';
  let oldGroupId = null;
  let inviteLink = null;
  if (command.args.length === 1) inviteLink = command.args[0];
  else if (command.args.length >= 2) {
    oldGroupId = command.args[0];
    inviteLink = command.args[1];
  }
  const inviteCode = extractGroupInviteCode(inviteLink);
  if (!inviteCode) {
    await sendBillingCard(sock, jid, 'TRANSFERÊNCIA DE GRUPO', [
      'Para transferir uma assinatura ativa, envie o convite do grupo de destino:',
      '*/transferirgrupo LINK_DO_NOVO_GRUPO*',
      '',
      'Se tiver mais de uma assinatura ou grupo comunitário, informe o ID do grupo de origem:',
      '*/transferirgrupo ID_DO_GRUPO_ATUAL LINK_DO_NOVO_GRUPO*',
      '',
      '💰 Valor normal: *' + formatMoney(PLANS.transfer.amountCents, { plainSpace: true }) + '* — cobrança única.',
      '💎 No Tico VIP Comunidade, há uma transferência gratuita a cada 7 dias.',
    ], msg, '🔁');
    return;
  }

  const now = new Date();
  const subscriptions = await findOwnerSubscriptions(models.Subscription, identity);
  const active = subscriptions.filter(item => isSubscriptionActive(item, now));
  let ownedCommunities = [];
  let communityRuntime = null;
  if (isCommunityDatabaseConfigured(communityRuntimeOverride)) {
    communityRuntime = getCommunityRuntime(communityRuntimeOverride);
    try {
      ownedCommunities = await communityRuntime.listCommunitySubscriptionsForOwner(identity);
    } catch (error) {
      console.error('[Tico VIP Comunidade] Falha ao conferir transferência semanal:', error.message);
      await sendBillingCard(sock, jid, 'TRANSFERÊNCIA INDISPONÍVEL', [
        'Não consegui verificar sua assinatura comunitária e a disponibilidade do benefício semanal.',
        'Nenhuma cobrança foi criada. Tente novamente mais tarde.',
      ], msg, '⚠️');
      return;
    }
  }
  const activeCommunities = ownedCommunities.filter(item =>
    item.status === 'active' && new Date(item.expiresAt) > now
  );
  const communityGroups = activeCommunities.flatMap(community =>
    (community.groups || []).map(group => ({ community, group }))
  );

  if (!oldGroupId) {
    const availableSources = [
      ...active.map(item => ({ type: 'group', groupId: item.groupId })),
      ...communityGroups.map(item => ({ type: 'community', groupId: item.group.groupId })),
    ];
    if (availableSources.length === 1) oldGroupId = availableSources[0].groupId;
  }

  if (oldGroupId && isIncludedVipGroup(oldGroupId)) {
    await sendText(sock, jid, buildIncludedVipNotice([
      '✅ Este grupo já possui Tico VIP permanente, sem mensalidade.',
      'ℹ️ O benefício é vinculado a este grupo e não pode ser transferido.',
      '➡️ Para adicionar o Tico a outro grupo, consulte *' + prefix + 'planos*.',
    ]), msg);
    return;
  }

  const communitySource = communityGroups.find(item => item.group.groupId === oldGroupId) || null;
  if (communitySource) {
    const dedicatedJid = communitySource.community.dedicatedJid;
    const connectedJid = sock.user?.id || sock.user?.jid || null;
    const sameInstance = Boolean(dedicatedJid && connectedJid && (
      normalizarJid(connectedJid) === normalizarJid(dedicatedJid) ||
      await sameWhatsAppIdentity(connectedJid, dedicatedJid, sock).catch(() => false)
    ));
    if (!sameInstance) {
      await sendBillingCard(sock, jid, 'USE O NÚMERO DEDICADO', [
        'Esta transferência pertence ao Tico VIP Comunidade.',
        'Envie o comando ao número dedicado registrado na comunidade para que a troca aconteça na instância correta.',
      ], msg, '📱');
      return;
    }

    const pending = await models.Payment.findOne({
      kind: 'transfer',
      groupId: oldGroupId,
      status: { $in: ['awaiting_payment', 'pending_review', 'processing'] },
    });
    if (pending) {
      await sendBillingCard(sock, jid, 'TRANSFERÊNCIA JÁ SOLICITADA', [
        'Já existe uma solicitação *' + pending.requestId + '* para este grupo.',
        'Aguarde a análise antes de abrir outra transferência.',
      ], msg, '⏳');
      return;
    }

    let target;
    try { target = await verifyFreeTransferDestination(sock, communitySource.community, oldGroupId, inviteCode); }
    catch {
      await sendBillingCard(sock, jid, 'DESTINO NÃO CONFIRMADO', [
        'Não consegui confirmar que o destino pertence à mesma Comunidade do WhatsApp.',
        'Envie um convite atualizado ao número dedicado. Nenhuma cobrança ou reserva foi criada.',
      ], msg, '\u26a0\ufe0f');
      return;
    }

    const requestId = newRequestId();
    const reservation = await communityRuntime.reserveFreeGroupTransfer({
      communityId: communitySource.community.communityId,
      requestId,
      reservedAt: now,
    });
    if (!reservation.reserved) {
      const message = reservation.reason === 'TRANSFER_PENDING'
        ? [
          'Já existe uma transferência gratuita aguardando aprovação.',
          'Pedido: *' + (reservation.pendingRequestId || 'em análise') + '*.',
        ]
        : reservation.reason === 'WEEKLY_LIMIT'
          ? [
            'A transferência gratuita desta comunidade já foi utilizada nos últimos 7 dias.',
            reservation.nextAvailableAt
              ? 'O benefício estará disponível novamente em *' + reservation.nextAvailableAt.toLocaleString('pt-BR', { timeZone: TZ }) + '*.'
              : 'Tente novamente depois de completar o intervalo de 7 dias.',
          ]
          : ['A assinatura comunitária não está ativa para utilizar este benefício.'];
      await sendBillingCard(sock, jid, 'BENEFÍCIO SEMANAL INDISPONÍVEL', message, msg, 'ℹ️');
      return;
    }

    try {
      const created = await createPayment(sock, msg, jid, identity, models, {
        requestId,
        kind: 'transfer',
        plan: 'transfer',
        amountCents: 0,
        groupId: oldGroupId,
        inviteCode,
        inviteLink: 'https://chat.whatsapp.com/' + inviteCode,
        freeTransfer: true,
        freeTransferCommunityId: communitySource.community.communityId,
        destinationGroupId: target.groupId,
        destinationGroupName: target.groupName,
      }, prefix, { communityRuntimeOverride, communityGroupManagerOverride });
      if (!created) {
        await communityRuntime.releaseFreeGroupTransferReservation({
          communityId: communitySource.community.communityId,
          requestId,
        });
      }
    } catch (error) {
      await communityRuntime.releaseFreeGroupTransferReservation({
        communityId: communitySource.community.communityId,
        requestId,
      }).catch(() => {});
      throw error;
    }
    return;
  }

  if (!oldGroupId && active.length === 0 && getIncludedVipGroupsForOwner(identity.aliases || []).length) {
    await sendText(sock, jid, buildIncludedVipNotice([
      '✅ Seu acesso VIP permanente já está vinculado aos grupos contemplados.',
      'ℹ️ A transferência de ' + formatMoney(PLANS.transfer.amountCents, { plainSpace: true }) + ' vale apenas para assinaturas mensais ativas.',
      '➡️ Para adicionar o Tico a outro grupo, consulte *' + prefix + 'planos*.',
    ]), msg);
    return;
  }
  if (!oldGroupId || !active.some(item => item.groupId === oldGroupId)) {
    const message = active.length + communityGroups.length > 1
      ? [
        'Encontrei mais de uma assinatura ou grupo ativo vinculado a você.',
        'Consulte */minhamensalidade* e informe o ID do grupo de origem no comando.',
      ]
      : [
        'Não localizei uma assinatura ativa ou grupo comunitário que possa ser transferido.',
        'A transferência só pode ser solicitada enquanto a assinatura estiver ativa.',
      ];
    await sendBillingCard(sock, jid, 'NÃO FOI POSSÍVEL TRANSFERIR', message, msg, '⚠️');
    return;
  }

  const pending = await models.Payment.findOne({
    kind: 'transfer',
    groupId: oldGroupId,
    status: { $in: ['awaiting_payment', 'pending_review', 'processing'] },
  });
  if (pending) {
    await sendBillingCard(sock, jid, 'TRANSFERÊNCIA JÁ SOLICITADA', [
      'Já existe uma solicitação *' + pending.requestId + '* para este grupo.',
      'Aguarde a análise antes de abrir outra transferência.',
    ], msg, '⏳');
    return;
  }

  const subscription = active.find(item => item.groupId === oldGroupId);
  await createPayment(sock, msg, jid, identity, models, transferValues(subscription, { inviteCode, inviteLink: 'https://chat.whatsapp.com/' + inviteCode }, now), prefix);
}

module.exports = { handlePaymentStatus, handleMySubscriptions, handleTransferRequest };
