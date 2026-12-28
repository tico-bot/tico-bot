'use strict';

const { isIncludedVipGroup } = require('../../../config/tico-vip-groups');
const { TICO_VIP_COMUNIDADE } = require('../../../config/tico-vip-comunidade');
const { parseRenewalArguments, calculatePackagePrice } = require('../../../services/tico-billing/renovacao');

const { PLANS } = require('./config');
const { isInviteExpirationPast, findInviteIntent, findOwnerSubscriptions } = require('./convites');
const { getCommunityRuntime, isCommunityDatabaseConfigured, paymentStatusLabel } = require('./utilidades');
const { sendBillingCard, sendIncludedVipGroupNotice } = require('./mensagens');
const { createPayment } = require('./pagamento');
const { collectOwnerSubscriptions, isSubscriptionActive, renewalValues } = require('../../../services/tico-billing/subscriptions');

async function handleRenewal(sock, msg, jid, identity, models, command, communityRuntimeOverride = null) {
  const parsed = parseRenewalArguments(command.args);
  if (parsed.valid && parsed.subscriptionId && isIncludedVipGroup(parsed.subscriptionId)) {
    await sendIncludedVipGroupNotice(sock, jid, msg, command.prefix);
    return;
  }
  if (!parsed.valid) {
    await sendBillingCard(sock, jid, 'DURAÇÃO DE RENOVAÇÃO INVÁLIDA', [
      'Use somente meses inteiros:',
      '• *' + command.prefix + 'renovar* — 1 mês (30 dias)',
      '• *' + command.prefix + 'renovar 60d* ou *' + command.prefix + 'renovar 2m* — 2 meses',
      '• *' + command.prefix + 'renovar 90d* ou *' + command.prefix + 'renovar 3m* — 3 meses',
      '• *' + command.prefix + 'renovar 5m* — 5 meses',
      '• *' + command.prefix + 'renovar 1a* — 1 ano',
      '',
      'Dias precisam ser múltiplos de 30. Exemplo inválido: *36d*.',
      'Para escolher uma assinatura específica, informe também o ID dela.',
    ], msg, '⚠️');
    return;
  }

  const now = new Date();
  const owned = await collectOwnerSubscriptions(models, identity, communityRuntimeOverride);
  const groupSubscriptions = owned.groups;
  const communitySubscriptions = owned.communities;
  if (owned.communityLookupFailed) {
    await sendBillingCard(sock, jid, 'RENOVA\u00c7\u00c3O INDISPON\u00cdVEL', [
      'N\u00e3o consegui consultar suas assinaturas comunit\u00e1rias neste momento.',
      'Tente novamente mais tarde ou fale com o suporte do Tico.',
    ], msg, '\u26a0\ufe0f');
    return;
  }

  const candidates = [
    ...groupSubscriptions
      .filter(item => item?.groupId && ['active', 'expired'].includes(item.status))
      .map(item => ({ type: 'group', id: item.groupId, plan: item.plan, subscription: item })),
    ...communitySubscriptions
      .filter(item => item?.communityId && ['active', 'expired', 'suspended', 'cancelled'].includes(item.status))
      .map(item => ({ type: 'community', id: item.communityId, plan: 'community', subscription: item })),
  ];

  let selected = null;
  if (parsed.subscriptionId) {
    selected = candidates.find(item => item.id === parsed.subscriptionId) || null;
    if (!selected) {
      await sendBillingCard(sock, jid, 'ASSINATURA NÃO ENCONTRADA', [
        'Não encontrei uma assinatura vinculada à sua identidade com esse ID.',
        'Consulte *' + command.prefix + 'minhamensalidade* e confira o identificador.',
      ], msg, '⚠️');
      return;
    }
  } else if (candidates.length === 1) {
    selected = candidates[0];
  } else if (candidates.length > 1) {
    const lines = [
      'Encontrei mais de uma assinatura vinculada a você.',
      'Informe o ID da assinatura que deseja renovar.',
      '',
    ];
    for (const item of candidates) {
      const title = item.type === 'community' ? 'Tico VIP Comunidade' : PLANS[item.plan]?.label || item.plan;
      lines.push('• *' + title + '*', 'ID: ' + item.id, '');
    }
    lines.push(
      'Exemplo: *' + command.prefix + 'renovar 2m ID_DA_ASSINATURA*.',
      'Também é possível informar o ID antes da duração.'
    );
    await sendBillingCard(sock, jid, 'ESCOLHA A ASSINATURA', lines, msg, '📌');
    return;
  }

  if (!selected) {
    await sendBillingCard(sock, jid, 'NENHUMA ASSINATURA ENCONTRADA', [
      'Não encontrei planos Básico, Tico VIP ou Tico VIP Comunidade vinculados à sua identidade.',
      'Para contratar pela primeira vez, consulte *' + command.prefix + 'planos*.',
    ], msg, 'ℹ️');
    return;
  }

  const durationMonths = parsed.months;
  const plan = selected.plan;
  const planConfig = PLANS[plan];
  if (!planConfig?.monthly) {
    await sendBillingCard(sock, jid, 'PLANO NÃO RENOVÁVEL', [
      'Este serviço não possui renovação mensal.',
    ], msg, '⚠️');
    return;
  }

  let pricing;
  let originalAmountCents = null;
  try {
    pricing = calculatePackagePrice(planConfig.amountCents, durationMonths);
    if (plan === 'community') {
      originalAmountCents = planConfig.originalAmountCents * durationMonths;
      if (!Number.isSafeInteger(originalAmountCents)) throw new RangeError('O valor de referência ultrapassa o limite permitido.');
    }
  } catch (error) {
    await sendBillingCard(sock, jid, 'DURAÇÃO FORA DO LIMITE', [
      'A duração escolhida ultrapassa o limite de cálculo do sistema.',
      'Escolha um período menor e tente novamente.',
    ], msg, '⚠️');
    return;
  }
  const pendingStatuses = ['awaiting_payment', 'pending_review', 'processing'];

  if (selected.type === 'community') {
    const community = selected.subscription;
    if (['suspended', 'cancelled'].includes(community.status)) {
      await sendBillingCard(sock, jid, 'RENOVAÇÃO INDISPONÍVEL', [
        'Esta comunidade está suspensa ou cancelada.',
        'Fale com o responsável pelo Tico antes de solicitar uma nova cobrança.',
      ], msg, '⚠️');
      return;
    }

    const pending = await models.Payment.findOne({
      communityId: community.communityId,
      kind: 'community',
      $or: [
        { status: { $in: pendingStatuses } },
        { status: 'approved', fulfillmentStatus: { $in: ['processing', 'awaiting_invite'] } },
      ],
    });
    if (pending) {
      await sendBillingCard(sock, jid, 'RENOVAÇÃO JÁ SOLICITADA', [
        'Já existe uma solicitação *' + pending.requestId + '* para esta comunidade.',
        'Status: *' + paymentStatusLabel(pending.status, pending.fulfillmentStatus, 'community') + '*.',
        'Acompanhe com *' + command.prefix + 'statuspagamento ' + pending.requestId + '*.',
        'Não gere outro PIX enquanto este pedido estiver em andamento.',
      ], msg, '⏳');
      return;
    }

    await createPayment(sock, msg, jid, identity, models, renewalValues(selected, durationMonths, null, now), command.prefix);
    return;
  }

  const subscription = selected.subscription;
  const isCurrent = isSubscriptionActive(subscription, now);
  const pending = await models.Payment.findOne({
    groupId: subscription.groupId,
    kind: { $in: ['new', 'renewal'] },
    $or: [
      { status: { $in: pendingStatuses } },
      { status: 'approved', fulfillmentStatus: { $in: ['processing', 'awaiting_invite'] } },
    ],
  });
  if (pending) {
    await sendBillingCard(sock, jid, 'RENOVAÇÃO JÁ SOLICITADA', [
      'Já existe uma solicitação *' + pending.requestId + '* para este grupo.',
      'Acompanhe com *' + command.prefix + 'statuspagamento ' + pending.requestId + '*.',
      'Não gere outro PIX enquanto este pedido estiver em andamento.',
    ], msg, '⏳');
    return;
  }

  if (isCurrent) {
    await createPayment(sock, msg, jid, identity, models, renewalValues(selected, durationMonths, null, now), command.prefix);
    return;
  }

  const invite = await findInviteIntent(models.InviteIntent, identity);
  if (!invite || invite.groupId !== subscription.groupId || !invite.inviteCode) {
    await sendBillingCard(sock, jid, 'CONVITE NECESSÁRIO PARA REATIVAR', [
      'A assinatura deste grupo já venceu e o Tico pode ter saído dele.',
      'Envie um convite atualizado do grupo nesta conversa privada.',
      'Depois, solicite a renovação com *' + command.prefix + 'renovar ' + durationMonths + 'm ' + subscription.groupId + '*.',
      'O mesmo comando também aceita durações em dias múltiplos de 30.',
    ], msg, '📎');
    return;
  }
  if (isInviteExpirationPast(invite.inviteExpiresAt, now)) {
    await sendBillingCard(sock, jid, 'CONVITE EXPIRADO', [
      'O convite salvo para este grupo já expirou.',
      'Envie um novo link de convite do WhatsApp nesta conversa privada e depois solicite a renovação novamente.',
    ], msg, '⚠️');
    return;
  }

  const created = await createPayment(sock, msg, jid, identity, models, renewalValues(selected, durationMonths, invite, now), command.prefix);
  if (created) {
    await models.InviteIntent.updateOne(
      { _id: invite._id },
      { $set: { consumedAt: new Date() } }
    );
  }
}

module.exports = { handleRenewal };
