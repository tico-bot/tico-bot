'use strict';

const { unwrapMessageContent } = require('../../../utils/messaging/message-content');
const { TZ } = require('../../../utils/config/tempo');
const { invalidateVipSubscriptionCache } = require('../tico-vip');
const { invalidateGroupAccessCache } = require('../../../services/tico-group-access-policy');
const { isIncludedVipGroup } = require('../../../config/tico-vip-groups');
const { addCalendarMonths } = require('../../../services/tico-vip-comunidade/calendario-assinatura');

const { INVITE_INTENT_TTL_MS, PLANS } = require('./config');
const { formatMonthDuration, getOwnerQuery } = require('./utilidades');
const { sendText, billingCard, sendBillingCard, sendIncludedVipGroupNotice, plansResponse } = require('./mensagens');

function extractGroupInviteCode(text) {
  const match = String(text || '').match(/(?<![A-Za-z0-9./_-])(?:https?:\/\/)?chat\.whatsapp\.com\/([A-Za-z0-9_-]{8,})(?![A-Za-z0-9_-])/i);
  if (!match) return null;
  try {
    const url = new URL(match[0].startsWith('http') ? match[0] : 'https://' + match[0]);
    return url.hostname.toLowerCase() === 'chat.whatsapp.com' ? match[1] : null;
  } catch {
    return null;
  }
}

/**
 * Converte a expiração do convite nativo do WhatsApp para Date.
 * O protocolo representa esse campo como timestamp Unix em segundos,
 * mas aceita milissegundos e Long do protobuf para compatibilidade.
 */
function parseGroupInviteExpiration(value) {
  if (value === null || value === undefined || value === '') return null;
  const numericValue = typeof value?.toNumber === 'function' ? value.toNumber() : Number(value);
  if (!Number.isFinite(numericValue) || numericValue <= 0) return null;
  const timestamp = numericValue > 1e12 ? numericValue : numericValue * 1000;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Reconhece tanto URLs copiadas quanto cartões nativos groupInviteMessage.
 * O conteúdo é desembrulhado para cobrir mensagens efêmeras/encapsuladas.
 */
function extractGroupInviteDetails(caption, messageContent = null) {
  const content = unwrapMessageContent(messageContent);
  const nativeInvite = content?.groupInviteMessage;
  const nativeCode = String(nativeInvite?.inviteCode || '').trim();
  const inviteCode = /^[A-Za-z0-9_-]{8,}$/.test(nativeCode)
    ? nativeCode
    : extractGroupInviteCode(caption);

  if (!inviteCode) return null;

  const expiresAt = nativeInvite && inviteCode === nativeCode
    ? parseGroupInviteExpiration(nativeInvite.inviteExpiration)
    : null;
  const rawGroupId = typeof nativeInvite?.groupJid === 'string'
    ? nativeInvite.groupJid.trim()
    : '';
  const groupId = rawGroupId.endsWith('@g.us') ? rawGroupId : null;
  const groupName = typeof nativeInvite?.groupName === 'string'
    ? nativeInvite.groupName.trim() || null
    : null;

  return {
    inviteCode,
    inviteLink: 'https://chat.whatsapp.com/' + inviteCode,
    groupId,
    groupName,
    expiresAt,
    expired: Boolean(expiresAt && expiresAt.getTime() <= Date.now()),
    source: nativeInvite && inviteCode === nativeCode ? 'native' : 'link',
  };
}

function isInviteExpirationPast(value, now = new Date()) {
  if (!value) return false;
  const expiresAt = value instanceof Date ? value : new Date(value);
  return !Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() <= now.getTime();
}

async function sendExpiredInviteNotice(sock, jid, requestId, msg) {
  await sendBillingCard(sock, jid, 'CONVITE EXPIRADO', [
    '✅ O pagamento da solicitação *' + requestId + '* está confirmado.',
    '⚠️ O convite nativo do grupo expirou antes de o Tico conseguir entrar.',
    '',
    'Envie novamente um convite atualizado aqui nesta conversa privada.',
    'Não é necessário realizar outro pagamento. Assim que recebermos o novo convite, o Tico tentará entrar automaticamente.',
  ], msg, '⚠️');
}

function inviteResponse(prefix) {
  // O recebimento de convite apresenta exatamente o mesmo menu do comando /planos.
  return plansResponse(prefix);
}

async function handleInviteMessage(sock, msg, jid, caption, identity, models, prefix, messageContent) {
  const invite = extractGroupInviteDetails(caption, messageContent);
  if (!invite || !identity.ownerJid) return false;

  // A contratação deve continuar normalmente mesmo que o cartão nativo já
  // esteja expirado. A validade é guardada e só é avisada após a confirmação
  // manual do pagamento, quando o Tico realmente precisar entrar no grupo.
  let groupName = invite.groupName;
  let groupId = invite.groupId;
  if (!invite.expired && typeof sock.groupGetInviteInfo === 'function') {
    try {
      const info = await sock.groupGetInviteInfo(invite.inviteCode);
      groupName = info?.subject || info?.name || groupName;
      const resolvedGroupId = info?.id || info?.jid;
      if (typeof resolvedGroupId === 'string' && resolvedGroupId.endsWith('@g.us')) {
        groupId = resolvedGroupId;
      }
    } catch {
      // O convite textual pode ser registrado mesmo quando a consulta de metadados
      // falha temporariamente; a aceitação será confirmada no fluxo de aprovação.
    }
  }

  const { inviteCode, inviteLink } = invite;
  if (groupId && isIncludedVipGroup(groupId)) {
    let pendingPayment = null;
    if (models.Payment && typeof models.Payment.findOne === 'function') {
      const query = models.Payment.findOne({
        ...getOwnerQuery(identity),
        kind: 'new',
        plan: { $in: ['basic', 'support'] },
        status: { $in: ['awaiting_payment', 'pending_review', 'processing', 'approved'] },
      });
      pendingPayment = query && typeof query.sort === 'function'
        ? await query.sort({ createdAt: -1 })
        : await query;
    }

    const paymentStillNeedsInvite = pendingPayment && (
      pendingPayment.status === 'pending_review' ||
      pendingPayment.status === 'processing' ||
      (pendingPayment.status === 'approved' && pendingPayment.fulfillmentStatus === 'awaiting_invite')
    );

    // Se não existe pagamento em análise/aguardando convite, evita gerar
    // cobrança para um grupo que já possui acesso VIP permanente incluído.
    if (!paymentStillNeedsInvite) {
      if (pendingPayment?.status === 'awaiting_payment' && models.Payment.findOneAndUpdate) {
        await models.Payment.findOneAndUpdate(
          { _id: pendingPayment._id, status: 'awaiting_payment' },
          { $set: {
            status: 'cancelled',
            cancelledAt: new Date(),
            rejectionReason: 'Grupo com Tico VIP permanente incluído; cobrança dispensada.',
          } },
          { returnDocument: 'after' }
        );
      }
      await sendIncludedVipGroupNotice(sock, jid, msg, prefix, {
        paymentCancelled: pendingPayment?.status === 'awaiting_payment',
      });
      return true;
    }
  }

  await models.InviteIntent.findOneAndUpdate(
    {
      $or: [
        { ownerJid: { $in: identity.aliases } },
        { ownerAliases: { $in: identity.aliases } },
      ],
    },
    { $set: {
      ownerJid: identity.ownerJid,
      ownerAliases: identity.aliases,
      ownerPhone: identity.phone,
      ownerName: msg.pushName || 'Usuário',
      inviteCode,
      inviteLink,
      inviteExpiresAt: invite.expiresAt,
      groupId,
      groupName,
      expiresAt: new Date(Date.now() + INVITE_INTENT_TTL_MS),
      consumedAt: null,
    } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

  if (models.Payment && typeof models.Payment.findOne === 'function' &&
      typeof models.Payment.findOneAndUpdate === 'function') {
    const pendingQuery = models.Payment.findOne({
      ...getOwnerQuery(identity),
      kind: 'new',
      plan: { $in: ['basic', 'support'] },
      status: { $in: ['awaiting_payment', 'pending_review'] },
    });
    // Caso existam várias solicitações abertas, associe o convite à mais recente.
    const paymentAwaitingReview = pendingQuery && typeof pendingQuery.sort === 'function'
      ? await pendingQuery.sort({ createdAt: -1 })
      : await pendingQuery;

    if (paymentAwaitingReview) {
      const attached = await models.Payment.findOneAndUpdate(
        {
          _id: paymentAwaitingReview._id,
          kind: 'new',
          plan: { $in: ['basic', 'support'] },
          status: { $in: ['awaiting_payment', 'pending_review'] },
        },
        { $set: { inviteCode, inviteLink, inviteExpiresAt: invite.expiresAt, groupId, groupName } },
        { returnDocument: 'after' }
      );
      if (attached) {
        if (models.InviteIntent?.updateOne) {
          await models.InviteIntent.updateOne(
            { ownerJid: identity.ownerJid },
            { $set: { consumedAt: new Date(), groupId, groupName } }
          );
        }
        await sendBillingCard(sock, jid, 'CONVITE VINCULADO À SOLICITAÇÃO', [
          '✅ Link do grupo registrado na solicitação *' + attached.requestId + '*.',
          '',
          'Assim que o responsável confirmar seu pagamento, o Tico entrará automaticamente nesse grupo.',
        ], msg, '📎');
        return true;
      }
    }
  }

  const activated = await fulfillAwaitingInvite(sock, msg, jid, identity, models, {
    inviteCode,
    inviteLink,
    expiresAt: invite.expiresAt,
    expired: invite.expired,
    groupId,
    groupName,
  });
  if (activated) return true;

  await sendText(sock, jid, inviteResponse(prefix), msg);
  return true;
}

async function findInviteIntent(InviteIntent, identity) {
  return InviteIntent.findOne({
    $or: [
      { ownerJid: { $in: identity.aliases } },
      { ownerAliases: { $in: identity.aliases } },
    ],
    consumedAt: null,
    expiresAt: { $gt: new Date() },
  });
}

async function findOwnerSubscriptions(Subscription, identity) {
  if (!identity.ownerJid) return [];
  const result = await Subscription.find({ ...getOwnerQuery(identity), status: { $in: ['active', 'expired'] } });
  return Array.isArray(result) ? result : [];
}

async function fulfillAwaitingInvite(sock, msg, jid, identity, models, invite) {
  if (!models.Payment || typeof models.Payment.findOne !== 'function') return false;

  const pendingFilter = {
    ...getOwnerQuery(identity),
    status: 'approved',
    fulfillmentStatus: 'awaiting_invite',
    plan: { $in: ['basic', 'support'] },
  };
  let pending = await models.Payment.findOne({ ...pendingFilter, kind: 'new' });
  if (!pending && invite.groupId) {
    pending = await models.Payment.findOne({
      ...pendingFilter,
      kind: 'renewal',
      groupId: invite.groupId,
    });
  }
  if (!pending) return false;

  // Só avisa sobre expiração depois que o pagamento foi aprovado manualmente.
  // Antes disso, a validade permanece guardada para a conferência posterior.
  if (invite.expired || isInviteExpirationPast(invite.expiresAt)) {
    await sendExpiredInviteNotice(sock, jid, pending.requestId, msg);
    return true;
  }

  const payment = await models.Payment.findOneAndUpdate(
    { _id: pending._id, status: 'approved', fulfillmentStatus: 'awaiting_invite' },
    { $set: { fulfillmentStatus: 'processing' } },
    { returnDocument: 'after' }
  );
  if (!payment) {
    await sendBillingCard(sock, jid, 'ATIVAÇÃO EM ANDAMENTO', [
      'Seu pagamento já está confirmado e o Tico está processando a entrada no grupo.',
      'Aguarde alguns instantes.',
    ], msg, '⏳');
    return true;
  }

  let joinedGroupId = null;
  try {
    let groupId = invite.groupId || null;
    let groupName = invite.groupName || null;

    if (!groupId && typeof sock.groupGetInviteInfo === 'function') {
      try {
        const info = await sock.groupGetInviteInfo(invite.inviteCode);
        groupId = info?.id || info?.jid || null;
        groupName = info?.subject || info?.name || groupName;
      } catch {}
    }

    const now = new Date();
    if (payment.groupId && payment.groupId !== groupId) {
      throw new Error('O convite enviado não corresponde ao grupo da assinatura que aguarda reativação.');
    }
    let existing = groupId ? await models.Subscription.findOne({ groupId }) : null;
    if (existing && existing.ownerJid !== payment.ownerJid) {
      throw new Error('Esse grupo já está vinculado a outra assinatura.');
    }

    let alreadyJoined = false;
    if (groupId && typeof sock.groupFetchAllParticipating === 'function') {
      try {
        const groups = await sock.groupFetchAllParticipating();
        alreadyJoined = Boolean(groups?.[groupId]);
      } catch {}
    }

    if (!alreadyJoined) {
      const joined = await sock.groupAcceptInvite(invite.inviteCode);
      if (typeof joined === 'string' && joined.endsWith('@g.us')) groupId = joined;
      else if (joined?.id?.endsWith('@g.us')) groupId = joined.id;
      joinedGroupId = groupId;
    }
    if (!groupId || !groupId.endsWith('@g.us')) {
      throw new Error('O WhatsApp não retornou o identificador do grupo após aceitar o convite.');
    }

    if (!existing || existing.groupId !== groupId) {
      existing = await models.Subscription.findOne({ groupId });
    }
    if (existing && existing.ownerJid !== payment.ownerJid) {
      throw new Error('Esse grupo já está vinculado a outra assinatura.');
    }

    const alreadyRegisteredForPayment = existing?.lastPaymentRequestId === payment.requestId;
    const baseDate = existing && new Date(existing.expiresAt) > now ? existing.expiresAt : now;
    const subscriptionValues = {
      groupId,
      groupName: groupName || existing?.groupName || null,
      ownerJid: payment.ownerJid,
      ownerAliases: payment.ownerAliases || [],
      ownerPhone: payment.ownerPhone,
      ownerName: payment.ownerName,
      plan: payment.plan,
      amountCents: PLANS[payment.plan].amountCents,
      status: 'active',
      startedAt: existing?.startedAt || now,
      expiresAt: alreadyRegisteredForPayment
        ? existing.expiresAt
        : addCalendarMonths(baseDate, payment.durationMonths || 1),
      reminderForExpiry: null,
      lastPaymentRequestId: payment.requestId,
    };

    const subscription = alreadyRegisteredForPayment
      ? existing
      : existing
        ? await models.Subscription.findOneAndUpdate(
          { groupId, ownerJid: payment.ownerJid },
          { $set: subscriptionValues },
          { returnDocument: 'after' }
        )
        : await models.Subscription.create(subscriptionValues);
    if (!subscription) throw new Error('Não consegui registrar a assinatura do grupo.');
    invalidateVipSubscriptionCache(groupId);
    invalidateGroupAccessCache(groupId);

    if (models.InviteIntent?.updateOne) {
      await models.InviteIntent.updateOne(
        { ownerJid: identity.ownerJid },
        { $set: { consumedAt: now, groupId, groupName } }
      );
    }

    const completed = await models.Payment.findOneAndUpdate(
      { _id: payment._id, status: 'approved', fulfillmentStatus: 'processing' },
      { $set: {
        fulfillmentStatus: 'completed',
        groupId,
        inviteCode: invite.inviteCode,
        inviteLink: invite.inviteLink,
        inviteExpiresAt: invite.expiresAt || null,
      } },
      { returnDocument: 'after' }
    );
    if (!completed) throw new Error('Não consegui marcar a ativação do grupo como concluída.');

    joinedGroupId = null;
    await sock.sendMessage(payment.ownerJid, {
      text: billingCard('PAGAMENTO CONFIRMADO E TICO ADICIONADO', [
        '✅ A solicitação *' + payment.requestId + '* foi aprovada.',
        '',
        '👥 Grupo: *' + (groupName || groupId) + '*',
        '📦 Plano: *' + PLANS[payment.plan].label + '*',
        '📆 Período contratado: *' + formatMonthDuration(payment.durationMonths) + '*.',
        '📅 Vencimento: *' + new Date(subscription.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) + '*',
        '',
        'O Tico já entrou no grupo e está pronto para uso.',
        'Obrigado por escolher o Tico Bot! ❤️',
      ], '✅'),
    }).catch(() => {});
    return true;
  } catch (error) {
    if (joinedGroupId && typeof sock.groupLeave === 'function') {
      await sock.groupLeave(joinedGroupId).catch(leaveError => {
        console.error('[cobranca] Não foi possível sair do grupo após falha na ativação:', leaveError.message);
      });
    }
    await models.Payment.updateOne(
      { _id: payment._id, status: 'approved', fulfillmentStatus: 'processing' },
      { $set: { fulfillmentStatus: 'awaiting_invite' } }
    );
    if (isInviteExpirationPast(invite.expiresAt)) {
      await sendExpiredInviteNotice(sock, jid, payment.requestId, msg);
      return true;
    }
    console.error('[cobranca] Falha ao adicionar o Tico após receber o convite:', error);
    await sendBillingCard(sock, jid, 'NÃO FOI POSSÍVEL ENTRAR NO GRUPO', [
      '⚠️ Recebi o convite, mas não consegui adicionar o Tico.',
      'Motivo: ' + error.message,
      '',
      'Envie um link de convite atualizado ou fale com o responsável.',
      'Seu pagamento continua confirmado.',
    ], msg, '⚠️');
    return true;
  }
}

module.exports = {
  extractGroupInviteCode,
  parseGroupInviteExpiration,
  extractGroupInviteDetails,
  isInviteExpirationPast,
  inviteResponse,
  handleInviteMessage,
  findInviteIntent,
  findOwnerSubscriptions,
};
