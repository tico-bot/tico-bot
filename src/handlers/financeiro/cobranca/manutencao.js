'use strict';

const { TZ } = require('../../../utils/config/tempo');
const { invalidateVipSubscriptionCache } = require('../tico-vip');
const { isIncludedVipGroup } = require('../../../config/tico-vip-groups');

const { REMINDER_WINDOW_MS } = require('./config');
const { getModelSet, getCommunityRuntime } = require('./utilidades');
const { billingCard } = require('./mensagens');

async function processCommunityBillingMaintenance(sock, communityRuntimeOverride = null, now = new Date(), modelOverrides = null) {
  const communityRuntime = getCommunityRuntime(communityRuntimeOverride);
  const { Payment } = getModelSet(modelOverrides);
  const hasPendingRenewal = async subscription => {
    const awaitingReview = await Payment.findOne({ communityId: subscription.communityId, kind: 'community', status: { $in: ['pending_review', 'processing'] } });
    if (awaitingReview) return awaitingReview;
    return Payment.findOne({ communityId: subscription.communityId, kind: 'community', status: 'approved', fulfillmentStatus: 'processing', reviewedAt: { $ne: null }, fulfillmentBlocked: true });
  };
  return communityRuntime.processCommunitySubscriptionMaintenance(sock, now, async subscription =>
    Boolean(await hasPendingRenewal(subscription))
  );
}

async function processBillingMaintenance(sock, modelOverrides, now = new Date()) {
  const models = getModelSet(modelOverrides);
  const { Subscription, Payment } = models;
  if (typeof Payment?.find === 'function' && typeof Payment?.findOneAndUpdate === 'function') {
    try {
      let due = Payment.find({ kind: 'renewal', status: 'approved', fulfillmentStatus: 'processing', fulfillmentBlocked: true,
        fulfillmentRetryAllowed: true, reviewedAt: { $ne: null }, fulfillmentRetryAt: { $lte: now }, fulfillmentAttempts: { $lt: 3 } });
      if (typeof due?.limit === 'function') due = due.limit(5);
      const payments = await due;
      for (const payment of (Array.isArray(payments) ? payments : []).slice(0, 5)) {
        await require('./administracao').resumeVerifiedActivation(sock, models, payment.requestId, { automatic: true, now });
      }
    } catch (error) { console.warn('[cobranca] Retentativa de renovação pendente indisponível.'); }
  }
  const result = await Subscription.find({ status: 'active' });
  const rows = Array.isArray(result) ? result : [];
  const remindersBefore = new Date(now.getTime() + REMINDER_WINDOW_MS);

  for (const sub of rows) {
    // Grupos incluídos permanentemente no VIP não têm cobrança nem vencimento.
    if (isIncludedVipGroup(sub.groupId)) continue;
    const expiresAt = new Date(sub.expiresAt);
    if (Number.isNaN(expiresAt.getTime())) continue;

    if (expiresAt <= now) {
      if (Payment && typeof Payment.findOne === 'function') {
        const renewalAwaitingReview = await Payment.findOne({
          groupId: sub.groupId,
          kind: 'renewal',
          status: { $in: ['pending_review', 'processing'] },
        });
        // A pessoa já informou o pagamento e aguarda conferência: preserve
        // o acesso durante a análise manual para não remover o Tico do grupo.
        if (renewalAwaitingReview) continue;
        const confirmedRenewal = await Payment.findOne({ groupId: sub.groupId, kind: 'renewal', status: 'approved',
          fulfillmentStatus: 'processing', reviewedAt: { $ne: null }, fulfillmentBlocked: true });
        if (confirmedRenewal) continue;
      }

      const expired = await Subscription.findOneAndUpdate(
        { _id: sub._id, status: 'active', expiresAt: { $lte: now } },
        { $set: { status: 'expired' } },
        { returnDocument: 'after' }
      );
      if (!expired) continue;
      invalidateVipSubscriptionCache(sub.groupId);
      await sock.sendMessage(sub.groupId, {
        text: billingCard('MENSALIDADE VENCIDA', [
          '⌛ A mensalidade deste grupo venceu e o acesso do Tico foi encerrado.',
          'Para reativar, o responsável deve enviar um convite atualizado no privado e depois usar *!renovar ' + sub.groupId + '*.',
        ], '⌛'),
      }).catch(() => {});
      if (typeof sock.groupLeave === 'function') {
        await sock.groupLeave(sub.groupId).catch(error => {
          console.error('[cobranca] Não foi possível sair do grupo após vencimento:', error.message);
        });
      }
      if (sub.ownerJid) {
        await sock.sendMessage(sub.ownerJid, {
          text: billingCard('MENSALIDADE VENCIDA', [
            '⌛ A mensalidade do grupo *' + (sub.groupName || sub.groupId) + '* venceu.',
            'Envie um convite atualizado ao Tico no privado e depois solicite a renovação com *!renovar ' + sub.groupId + '*.',
          ], '⌛'),
        }).catch(() => {});
      }
      continue;
    }

    if (expiresAt <= remindersBefore) {
      const reminder = await Subscription.findOneAndUpdate(
        {
          _id: sub._id, status: 'active', expiresAt,
          reminderForExpiry: { $ne: expiresAt },
        },
        { $set: { reminderForExpiry: expiresAt } },
        { returnDocument: 'after' }
      );
      if (!reminder) continue;
      await sock.sendMessage(sub.groupId, {
        text: billingCard('LEMBRETE DE RENOVAÇÃO', [
          '⏰ Atenção: a mensalidade deste grupo está próxima do vencimento.',
          '📅 Data de vencimento: *' + expiresAt.toLocaleDateString('pt-BR', { timeZone: TZ }) + '*.',
          'Para manter o Tico no grupo, solicite a renovação no privado com *!renovar ' + sub.groupId + '*.',
        ], '⏰'),
      }).catch(() => {});
      if (sub.ownerJid) {
        await sock.sendMessage(sub.ownerJid, {
          text: billingCard('LEMBRETE DE RENOVAÇÃO', [
            '⏰ A mensalidade do grupo *' + (sub.groupName || sub.groupId) + '* vence em *' +
              expiresAt.toLocaleDateString('pt-BR', { timeZone: TZ }) + '*.',
            'Renove antes do vencimento pelo privado com *!renovar ' + sub.groupId + '*.',
          ], '⏰'),
        }).catch(() => {});
      }
    }
  }
}

module.exports = { processCommunityBillingMaintenance, processBillingMaintenance };
