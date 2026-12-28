'use strict';

const { normalizarJid, sameWhatsAppIdentity } = require('../../../utils/identity/identity');
const { TZ } = require('../../../utils/config/tempo');
const { invalidateVipSubscriptionCache } = require('../tico-vip');
const { invalidateGroupAccessCache } = require('../../../services/tico-group-access-policy');
const { addCalendarMonths } = require('../../../services/tico-vip-comunidade/calendario-assinatura');
const communityGroupManager = require('../../../services/tico-vip-comunidade/gestao-grupos');

const { ADMIN_JID, PLANS } = require('./config');
const { isAllowedBillingOrder } = require('../../../config/tico-billing-plans');
const {
  formatMoney,
  formatMonthDuration,
  getModelSet,
  buildIdentity,
  getOwnerQuery,
  isBillingRecordOwner,
  getCommunityRuntime,
  isCommunityDatabaseConfigured,
  paymentStatusLabel,
} = require('./utilidades');
const { isInviteExpirationPast } = require('./convites');
const { sendText, billingCard, sendAdminBillingCard } = require('./mensagens');

async function handleAdminCommand(sock, msg, jid, models, command, vipModelOverrides = null, communityRuntimeOverride = null, communityGroupManagerOverride = null) {
  if (['vipchamados', 'vipresolver', 'vipnovidade'].includes(command.name)) {
    return require('../tico-vip').handleAdminCommand(sock, msg, jid, command, {
      billing: models,
      vip: vipModelOverrides,
      communityRuntime: communityRuntimeOverride,
    });
  }
  const Payment = models.Payment;
  const Subscription = models.Subscription;
  const requestId = String(command.args[0] || '').toUpperCase();

  if (command.name === 'pagamentos') {
    const result = await Payment.find({ status: 'pending_review' });
    const rows = (Array.isArray(result) ? result : [])
      .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0)).slice(0, 40);
    if (!rows.length) {
      await sendAdminBillingCard(sock, jid, 'FILA DE PAGAMENTOS', [
        '✅ Não há pagamentos aguardando conferência.',
      ], msg, '🧾');
      return;
    }
    const lines = [];
    for (const payment of rows) {
      lines.push(
        '*' + payment.requestId + '* — ' + (payment.ownerName || 'Usuário'),
        '📱 ' + (payment.ownerPhone || payment.ownerJid),
        '📦 ' + PLANS[payment.plan].label + ' — ' + (payment.freeTransfer === true ? 'GRATUITA — benefício semanal' : formatMoney(payment.amountCents)),
        '📅 ' + new Date(payment.paymentReportedAt || payment.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: TZ }),
        ''
      );
    }
    lines.push('Use ' + command.prefix + 'consultarpagamento ID para abrir os detalhes do pedido.');
    await sendText(sock, jid, billingCard('PAGAMENTOS AGUARDANDO CONFERÊNCIA', lines, '🧾', { admin: true }), msg);
    return;
  }

  if (command.name === 'mensalidades') {
    const result = await Subscription.find({});
    const rows = (Array.isArray(result) ? result : [])
      .sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt)).slice(0, 60);
    let communityRows = [];
    let communityLookupFailed = false;
    if (isCommunityDatabaseConfigured(communityRuntimeOverride)) {
      try {
        communityRows = await getCommunityRuntime(communityRuntimeOverride).listAllCommunitySubscriptions();
      } catch (error) {
        communityLookupFailed = true;
        console.error('[Tico VIP Comunidade] Falha ao listar assinaturas no painel financeiro:', error.message);
      }
    }
    if (!rows.length && !communityRows.length) {
      await sendAdminBillingCard(sock, jid, 'MENSALIDADES DO TICO', [
        communityLookupFailed
          ? 'Não existem mensalidades cadastradas no banco principal; não foi possível consultar o banco comunitário.'
          : 'Não existem mensalidades cadastradas no sistema.',
      ], msg, communityLookupFailed ? '⚠️' : '📅');
      return;
    }
    const lines = [];
    for (const sub of rows) {
      lines.push(
        '👥 *' + (sub.groupName || sub.groupId) + '*',
        '🆔 ' + sub.groupId,
        '👤 ' + (sub.ownerName || sub.ownerJid),
        '📦 ' + PLANS[sub.plan].label + ' — ' + formatMoney(sub.amountCents),
        '📍 ' + (sub.status === 'active' && new Date(sub.expiresAt) > new Date() ? 'Ativa' : 'Vencida') +
          ' · vence em ' + new Date(sub.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }),
        ''
      );
    }
    if (communityRows.length) lines.push('💎 *TICO VIP COMUNIDADE*', '');
    for (const community of communityRows) {
      const active = community.status === 'active' && new Date(community.expiresAt) > new Date();
      lines.push(
        '🆔 Comunidade: ' + community.communityId,
        '🔧 Instância: ' + community.instanceId,
        '👤 ' + (community.ownerName || community.ownerJid),
        '📱 ' + (community.ownerPhone || 'Telefone não informado'),
        '👥 Grupos: ' + (community.groups || []).length + '/2',
        '📱 Número dedicado: ' + (community.dedicatedNumber ? 'Cadastrado' : 'Aguardando aquisição'),
        '🔐 Sessão WhatsApp: ' + (community.dedicatedJid ? 'Identidade autenticada' : 'Aguardando QR Code'),
        '🤖 Personalização: ' + ([community.botIdentity?.displayName ? 'nome' : null, community.botIdentity?.profileImageConfigured ? 'foto' : null].filter(Boolean).join(' e ') || 'Padrão'),
        '📦 ' + PLANS.community.label + ' — ' + formatMoney(community.amountCents),
        '📍 ' + (active ? 'Ativa' : 'Vencida') + ' · vence em ' +
          (community.expiresAt ? new Date(community.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) : 'não definido'),
        ''
      );
    }
    if (communityLookupFailed) {
      lines.push('⚠️ Não foi possível consultar o banco de assinaturas comunitárias.');
    }
    await sendText(sock, jid, billingCard('MENSALIDADES DO TICO', lines, '📅', { admin: true }), msg);
    return;
  }

  if (command.name === 'consultarpagamento') {
    if (!requestId) {
      await sendAdminBillingCard(sock, jid, 'CONSULTAR PAGAMENTO', [
        'Informe o código da solicitação.',
        'Exemplo: */consultarpagamento TK-1A2B3C4D*.',
      ], msg, '🔎');
      return;
    }
    const payment = await Payment.findOne({ requestId });
    if (!payment) {
      await sendAdminBillingCard(sock, jid, 'SOLICITAÇÃO NÃO ENCONTRADA', [
        'Não encontrei um pagamento com esse código.',
      ], msg, '⚠️');
      return;
    }
    await sendText(sock, jid, billingCard('DETALHES DO PAGAMENTO', [
      '🧾 Código: *' + payment.requestId + '*',
      '👤 Cliente: ' + (payment.ownerName || 'Usuário'),
      '📱 Telefone: ' + (payment.ownerPhone || 'Não disponível'),
      '🆔 Remetente: ' + payment.ownerJid,
      '📦 Serviço: ' + PLANS[payment.plan].label,
      '💰 Valor: ' + (payment.freeTransfer === true ? 'GRATUITA — benefício semanal' : formatMoney(payment.amountCents)),
      '📍 Status: *' + paymentStatusLabel(payment.status, payment.fulfillmentStatus, payment.plan, payment.fulfillmentBlocked, payment.freeTransfer) + '*',
      '📌 Etapa de ativação: ' + (payment.fulfillmentStatus || 'Não se aplica'),
      '👥 Grupo atual: ' + (payment.groupId || 'Não se aplica'),
      '🆔 Comunidade: ' + (payment.communityId || 'Não se aplica'),
      '🏷️ Preço original: ' + (payment.originalAmountCents ? formatMoney(payment.originalAmountCents) : 'Não se aplica'),
      '📆 Duração: ' + (payment.durationMonths ? formatMonthDuration(payment.durationMonths) : 'Não se aplica'),
      '🔗 Convite: ' + (payment.inviteLink || 'Não informado'),
      '📅 Criado em: ' + new Date(payment.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: TZ }),
      '📅 Informado em: ' + (payment.paymentReportedAt ? new Date(payment.paymentReportedAt).toLocaleString('pt-BR', { timeZone: TZ }) : 'Ainda não informado'),
    ], '🔎', { admin: true }), msg);
    return;
  }

  if (command.name === 'recusarpagamento') {
    if (!requestId) {
      await sendAdminBillingCard(sock, jid, 'RECUSAR PAGAMENTO', [
        'Informe o código da solicitação.',
        'Exemplo: */recusarpagamento TK-1A2B3C4D*.',
      ], msg, '❌');
      return;
    }
    const payment = await Payment.findOneAndUpdate(
      { requestId, status: 'pending_review' },
      { $set: { status: 'rejected', reviewedAt: new Date(), reviewedBy: ADMIN_JID } },
      { returnDocument: 'after' }
    );
    if (!payment) {
      await sendAdminBillingCard(sock, jid, 'PAGAMENTO NÃO ENCONTRADO', [
        'Não localizei um pedido com esse código na fila de conferência.',
        'Confira o código e veja se a solicitação já foi analisada.',
      ], msg, '⚠️');
      return;
    }
    if (payment.freeTransfer === true && payment.freeTransferCommunityId) {
      await getCommunityRuntime(communityRuntimeOverride).releaseFreeGroupTransferReservation({
        communityId: payment.freeTransferCommunityId,
        requestId: payment.requestId,
      }).catch(error => console.error('[Tico VIP Comunidade] Não foi possível liberar a reserva após recusa:', error.message));
    }
    await sock.sendMessage(payment.ownerJid, {
      text: billingCard(
        payment.freeTransfer === true ? 'TRANSFERÊNCIA GRATUITA NÃO APROVADA' : 'PAGAMENTO NÃO APROVADO',
        [
          '❌ O pedido *' + payment.requestId + '* não foi aprovado após a conferência.',
          payment.freeTransfer === true
            ? 'O benefício semanal não foi consumido. Você poderá fazer uma nova solicitação depois de corrigir o motivo informado pelo responsável.'
            : 'Fale com o responsável do Tico para conferir o motivo e receber orientação. Não envie outro PIX sem verificar antes.',
        ],
        '❌'
      ),
    }).catch(() => {});
    await sendAdminBillingCard(sock, jid, 'PAGAMENTO RECUSADO', [
      'O pedido *' + requestId + '* foi recusado.',,
      'O cliente já recebeu uma mensagem com o resultado da análise.',
    ], msg, '❌');
    return;
  }

  if (command.name === 'retomarativacao') {
    const result = await resumeVerifiedActivation(sock, models, requestId, { msg, jid, communityRuntimeOverride, communityGroupManagerOverride });
    if (!result) await sendAdminBillingCard(sock, jid, 'ATIVAÇÃO INDISPONÍVEL', ['Não encontrei uma ativação confirmada que possa ser retomada com segurança.'], msg);
    return result;
  }

  if (command.name === 'confirmarpagamento') {
    if (!requestId) {
      await sendAdminBillingCard(sock, jid, 'CONFIRMAR PAGAMENTO', [
        'Informe o código da solicitação.',
        'Exemplo: */confirmarpagamento TK-1A2B3C4D*.',
      ], msg, '✅');
      return;
    }
    const payment = await Payment.findOneAndUpdate(
      { requestId, status: 'pending_review', automaticFreeTransfer: { $ne: true } },
      { $set: { status: 'processing', reviewedAt: new Date(), reviewedBy: ADMIN_JID } },
      { returnDocument: 'after' }
    );
    if (!payment) {
      await sendAdminBillingCard(sock, jid, 'PAGAMENTO NÃO ENCONTRADO', [
        'Não localizei um pedido com esse código na fila de conferência.',
        'Confira o código e o status da solicitação.',
      ], msg, '⚠️');
      return;
    }

    return fulfillClaimedPayment(sock, msg, jid, models, payment, communityRuntimeOverride, communityGroupManagerOverride);
  }
}

async function fulfillClaimedPayment(sock, msg, jid, models, payment, communityRuntimeOverride = null, communityGroupManagerOverride = null, { automaticFreeTransfer = false } = {}) {
  const { Payment, Subscription } = models;
  const requestId = payment.requestId;
  let joinedTargetGroupId = null;
  let transferMutationStarted = false;
  let needsNewInvite = false;
  try {
    if (!isAllowedBillingOrder(payment.kind, payment.plan)) {
      throw new Error('Serviço de cobrança inválido.');
    }
    const paymentIdentity = buildIdentity(payment.ownerJid, payment.ownerAliases || []);
    const ownerQuery = getOwnerQuery(paymentIdentity);
    const now = new Date();
    const isMonthly = payment.plan === 'basic' || payment.plan === 'support';
    let subscription;

    if (payment.kind === 'community' && payment.plan === 'community') {
      const communityRuntime = getCommunityRuntime(communityRuntimeOverride);
      const activation = await communityRuntime.activateCommunitySubscription({
        communityId: payment.communityId,
        instanceId: payment.instanceId,
        ownerJid: payment.ownerJid,
        ownerAliases: payment.ownerAliases || [],
        ownerPhone: payment.ownerPhone || null,
        ownerName: payment.ownerName || 'Responsável',
        amountCents: PLANS.community.amountCents,
        originalAmountCents: PLANS.community.originalAmountCents,
        durationMonths: payment.durationMonths || PLANS.community.durationMonths,
        campaign: payment.campaign || PLANS.community.campaign,
        paymentRequestId: payment.requestId,
      });

      const communitySubscription = activation.subscription;
      const provisioning = activation.provisioning || {};
      const started = provisioning.started || provisioning.reason === 'ALREADY_RUNNING';
      const waitingForDedicatedNumber = provisioning.reason === 'DEDICATED_NUMBER_NOT_CONFIGURED';

      await Payment.updateOne({ _id: payment._id, status: 'processing' }, {
        $set: {
          status: 'approved',
          fulfillmentStatus: started ? 'completed' : 'processing',
          reviewedAt: payment.reviewedAt || now,
          reviewedBy: payment.reviewedBy || ADMIN_JID,
        },
      });
      const ownerLines = [
        '✅ O pagamento da solicitação *' + payment.requestId + '* foi aprovado.',
        '💎 Seu *Tico VIP Comunidade* está ativo.',
        '⭐ Plano recomendado — promoção especial de Natal.',
        '💰 Valor pago: *' + formatMoney(payment.amountCents) + '* por *' + formatMonthDuration(payment.durationMonths) + '*.',
        '📅 Vencimento: *' + new Date(communitySubscription.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) + '*.',
        '🆔 ID da comunidade: *' + communitySubscription.communityId + '*.',
        started
          ? '📱 A instância dedicada foi iniciada ou já estava em execução.'
          : waitingForDedicatedNumber
            ? '🕒 A assinatura está ativa e aguarda a aquisição/configuração do número dedicado. Nenhum processo foi iniciado.'
            : '⚠️ A assinatura foi ativada, mas a instância ainda não confirmou a inicialização. O responsável do Tico foi informado.',
        '',
        'Guarde o ID da comunidade para renovar: *!renovar ' + communitySubscription.communityId + '*.',
        'O vínculo dos até dois grupos será feito pelos comandos de gestão da comunidade.',
      ];
      await sock.sendMessage(payment.ownerJid, {
        text: billingCard('TICO VIP COMUNIDADE ATIVADO', ownerLines, started ? '💎' : '⚠️'),
      }).catch(() => {});

      await sendAdminBillingCard(sock, jid, 'PAGAMENTO COMUNITÁRIO APROVADO', [
        'Pagamento *' + requestId + '* aprovado.',
        '👤 Cliente: ' + (payment.ownerName || payment.ownerJid),
        '🆔 Comunidade: ' + communitySubscription.communityId,
        '🔧 Instância: ' + communitySubscription.instanceId,
        '📅 Vencimento: ' + new Date(communitySubscription.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }),
        started
          ? '✅ Processo dedicado iniciado ou já ativo.'
          : waitingForDedicatedNumber
            ? '🕒 Aguardando compra/cadastro do número dedicado. O gerenciador não iniciou processo.'
            : '⚠️ Assinatura salva; processo ainda não iniciou: ' + (provisioning.error || provisioning.reason || 'verifique o gerenciador.'),
      ], msg, started ? '✅' : '⚠️').catch(() => {});
      return;
    }

    const inviteExpired = Boolean(
      payment.inviteCode && isInviteExpirationPast(payment.inviteExpiresAt, now)
    );
    if (payment.kind === 'new' && (!payment.inviteCode || inviteExpired)) {
      const approvalUpdate = {
        status: 'approved',
        fulfillmentStatus: 'awaiting_invite',
        reviewedAt: payment.reviewedAt || now,
        reviewedBy: payment.reviewedBy || ADMIN_JID,
      };
      if (inviteExpired) {
        // O PIX já foi confirmado. Remova o convite vencido, mas preserve
        // o grupo de destino quando ele já estiver associado ao pagamento.
        approvalUpdate.inviteCode = null;
        approvalUpdate.inviteLink = null;
        approvalUpdate.inviteExpiresAt = null;
        if (payment.groupId) {
          approvalUpdate.groupId = payment.groupId;
          approvalUpdate.groupName = payment.groupName || null;
        } else {
          approvalUpdate.groupId = null;
          approvalUpdate.groupName = null;
        }
      }
      await Payment.updateOne(
        { _id: payment._id, status: 'processing' },
        { $set: approvalUpdate }
      );

      const ownerLines = inviteExpired
        ? [
          '✅ A solicitação *' + payment.requestId + '* foi aprovada e o pagamento está confirmado.',
          '⚠️ O convite nativo que você enviou expirou antes de o Tico conseguir entrar no grupo.',
          '',
          '📎 Reenvie um novo convite atualizado aqui nesta conversa privada.',
          'Não é necessário realizar outro pagamento. Assim que recebermos o novo convite, o Tico tentará entrar automaticamente.',
        ]
        : [
          '✅ A solicitação *' + payment.requestId + '* foi aprovada.',
          '💰 Pagamento recebido: *' + formatMoney(payment.amountCents) + '*.',
          '',
          '📎 Ainda não recebemos o link de convite do grupo.',
          'Envie agora o link de convite do WhatsApp (chat.whatsapp.com) aqui nesta conversa privada.',
          'Assim que recebermos o link, o Tico entrará automaticamente no grupo e confirmará a ativação.',
        ];
      await sock.sendMessage(payment.ownerJid, {
        text: billingCard(inviteExpired ? 'PAGAMENTO CONFIRMADO — CONVITE EXPIRADO' : 'PAGAMENTO CONFIRMADO', ownerLines, inviteExpired ? '⚠️' : '✅'),
      }).catch(() => {});
      await sendAdminBillingCard(sock, jid, 'PAGAMENTO CONFIRMADO', inviteExpired
        ? [
          'A solicitação *' + requestId + '* foi aprovada e o pagamento está confirmado.',
          'O convite enviado expirou. O cliente foi orientado a reenviar um convite atualizado.',
          'A solicitação permanece aprovada e aguardando o novo convite.',
        ]
        : [
          'A solicitação *' + requestId + '* foi aprovada.',
          'O cliente foi avisado de que precisa enviar o link do grupo para o Tico entrar automaticamente.',
        ], msg, '✅');
      return;
    }

    if (payment.kind === 'renewal') {
      const current = await Subscription.findOne({ groupId: payment.groupId, ...ownerQuery });
      if (!current || !isBillingRecordOwner(current, paymentIdentity)) {
        throw new Error('A assinatura original não foi encontrada para o titular do pedido.');
      }
      const alreadyApplied = current.lastPaymentRequestId === payment.requestId;
      const currentExpired = current.status !== 'active' || !(new Date(current.expiresAt) > now);
      let botStillInGroup = false;
      if (!alreadyApplied && currentExpired && typeof sock.groupFetchAllParticipating === 'function') {
        try {
          const participating = await sock.groupFetchAllParticipating();
          botStillInGroup = Boolean(participating?.[payment.groupId]);
        } catch {}
      }
      if (!alreadyApplied && currentExpired && !botStillInGroup) {
        await Payment.updateOne({ _id: payment._id, status: 'processing' }, {
          $set: {
            status: 'approved',
            fulfillmentStatus: 'awaiting_invite',
            reviewedAt: payment.reviewedAt || now,
            reviewedBy: payment.reviewedBy || ADMIN_JID,
          },
        });
        await sock.sendMessage(payment.ownerJid, {
          text: billingCard('RENOVAÇÃO CONFIRMADA — CONVITE NECESSÁRIO', [
            '✅ O pagamento da renovação *' + payment.requestId + '* foi aprovado.',
            '⌛ A mensalidade venceu antes da conclusão da aprovação e o Tico já pode ter saído do grupo.',
            '📎 Envie um convite atualizado deste mesmo grupo nesta conversa privada.',
            'Não é necessário realizar outro pagamento. Após receber o convite, o Tico concluirá a renovação pelo período já pago.',
          ], '📎'),
        }).catch(() => {});
        await sendAdminBillingCard(sock, jid, 'RENOVAÇÃO APROVADA — AGUARDANDO CONVITE', [
          'Pagamento *' + payment.requestId + '* aprovado.',
          'O grupo *' + payment.groupId + '* venceu antes da conclusão da renovação.',
          'O cliente foi orientado a enviar um convite atualizado; o prazo pago será aplicado quando o Tico retornar.',
        ], msg, '📎');
        return;
      }
      const base = new Date(current.expiresAt) > now ? current.expiresAt : now;
      subscription = alreadyApplied ? current : await Subscription.findOneAndUpdate(
        { groupId: payment.groupId, ...ownerQuery },
        { $set: {
          plan: payment.plan,
          amountCents: PLANS[payment.plan].amountCents,
          status: 'active',
          expiresAt: addCalendarMonths(base, payment.durationMonths || 1),
          reminderForExpiry: null,
          ownerJid: payment.ownerJid,
          ownerAliases: payment.ownerAliases || [],
          ownerPhone: payment.ownerPhone,
          ownerName: payment.ownerName,
          lastPaymentRequestId: payment.requestId,
        } },
        { returnDocument: 'after' }
      );
      if (!subscription) throw new Error('Não consegui atualizar a assinatura para a renovação.');
      invalidateVipSubscriptionCache(payment.groupId);
    } else {
      if (!payment.inviteCode) throw new Error('O link de convite não está registrado na solicitação.');
      let targetGroupId = null;
      let targetGroupName = null;
      if (typeof sock.groupGetInviteInfo === 'function') {
        try {
          const info = await sock.groupGetInviteInfo(payment.inviteCode);
          targetGroupId = info?.id || info?.jid || null;
          targetGroupName = info?.subject || info?.name || null;
        } catch {}
      }
      if (!targetGroupId || !targetGroupId.endsWith('@g.us')) {
        needsNewInvite = payment.kind === 'new';
        throw new Error('Não consegui identificar o grupo pelo convite. Peça ao responsável um link de convite atualizado e tente novamente.');
      }

      if (payment.kind === 'transfer' && payment.destinationGroupId && payment.destinationGroupId !== targetGroupId) {
          throw new Error('O convite não corresponde ao destino validado da transferência.');
        }
        if (payment.kind === 'new' && payment.groupId && payment.groupId !== targetGroupId) {
        needsNewInvite = true;
        throw new Error('O convite não corresponde ao grupo associado ao pagamento.');
      }

      if (payment.kind === 'transfer') {
        if (targetGroupId === payment.groupId) {
          throw new Error('O link informado pertence ao mesmo grupo da assinatura atual. Envie o convite de outro grupo.');
        }
        if (payment.freeTransfer === true) {
          const communityRuntime = getCommunityRuntime(communityRuntimeOverride);
          const community = await communityRuntime.getCommunitySubscription(payment.freeTransferCommunityId);
          if (!community || !isBillingRecordOwner(community, paymentIdentity) || community.status !== 'active' || !(new Date(community.expiresAt) > now)) {
            throw new Error('A assinatura Tico VIP Comunidade não está ativa.');
          }
          if (community.freeGroupTransferPendingRequestId !== payment.requestId &&
              community.lastFreeGroupTransferRequestId !== payment.requestId) {
            throw new Error('A reserva da transferência gratuita não corresponde a esta solicitação. Solicite a revisão do responsável.');
          }
          const originStillLinked = (community.groups || []).some(group => group.groupId === payment.groupId);
          const targetAlreadyLinked = (community.groups || []).some(group => group.groupId === targetGroupId);
          if (!originStillLinked && !(community.lastFreeGroupTransferRequestId === payment.requestId && targetAlreadyLinked)) {
            throw new Error('O grupo de origem não está mais vinculado a esta assinatura comunitária.');
          }
          const sameInstance = Boolean(community.dedicatedJid && sock.user?.id && (
            normalizarJid(sock.user.id) === normalizarJid(community.dedicatedJid) ||
            await sameWhatsAppIdentity(sock.user.id, community.dedicatedJid, sock).catch(() => false)
          ));
          if (!sameInstance) {
            throw new Error('A aprovação precisa ser executada pelo número dedicado desta comunidade.');
          }
        } else {
          const originSubscription = await Subscription.findOne({
            groupId: payment.groupId,
            ...ownerQuery,
            status: 'active',
            expiresAt: { $gt: now },
          });
          if (!originSubscription || !isBillingRecordOwner(originSubscription, paymentIdentity)) {
            throw new Error('A assinatura do grupo de origem venceu ou não está ativa. Não é possível transferi-la pelo valor de ' + formatMoney(PLANS.transfer.amountCents, { plainSpace: true }) + '.');
          }
          const targetSubscription = await Subscription.findOne({ groupId: targetGroupId });
          if (targetSubscription) {
            throw new Error('O grupo de destino já possui uma assinatura registrada. A transferência foi interrompida.');
          }
        }
      } else {
        const existingSubscription = await Subscription.findOne({ groupId: targetGroupId });
        if (existingSubscription && !isBillingRecordOwner(existingSubscription, paymentIdentity)) {
          throw new Error('O grupo de destino já está vinculado a outra assinatura.');
        }
        if (existingSubscription?.status === 'active' &&
            existingSubscription.lastPaymentRequestId !== payment.requestId &&
            new Date(existingSubscription.expiresAt) > now) {
          throw new Error('O grupo de destino já possui uma assinatura ativa. Para renovar, escolha o plano pela assinatura existente.');
        }
      }

      const verifiedTargetGroupId = targetGroupId;
      let alreadyJoined = false;
      if (targetGroupId && typeof sock.groupFetchAllParticipating === 'function') {
        try {
          const groups = await sock.groupFetchAllParticipating();
          alreadyJoined = Boolean(groups?.[targetGroupId]);
        } catch {}
      }
      if (!alreadyJoined) {
        const joined = await sock.groupAcceptInvite(payment.inviteCode);
        if (typeof joined === 'string' && joined.endsWith('@g.us')) targetGroupId = joined;
        else if (joined?.id?.endsWith('@g.us')) targetGroupId = joined.id;
        joinedTargetGroupId = targetGroupId;
      }
      if (!targetGroupId) throw new Error('O WhatsApp não retornou o identificador do grupo após aceitar o convite.');
      if (targetGroupId !== verifiedTargetGroupId) {
        throw new Error('O grupo retornado pelo WhatsApp não corresponde ao convite verificado.');
      }

      if (payment.kind === 'transfer') {
        if (payment.freeTransfer === true) {
          const communityRuntime = getCommunityRuntime(communityRuntimeOverride);
          const community = await communityRuntime.getCommunitySubscription(payment.freeTransferCommunityId);
          let targetMetadata = null;
          if (typeof sock.groupMetadata === 'function') {
            targetMetadata = await sock.groupMetadata(targetGroupId);
          }
          const parentCommunityId = targetMetadata?.linkedParent || null;
          if (!parentCommunityId || targetMetadata?.isCommunity === true ||
              parentCommunityId !== community?.whatsappCommunityId) {
            throw new Error('O grupo de destino precisa pertencer à mesma Comunidade do WhatsApp que já abriga a assinatura.');
          }
          let parentMetadata = null;
          if (typeof sock.communityMetadata === 'function') {
            parentMetadata = await sock.communityMetadata(parentCommunityId).catch(() => null);
          }
          if (!parentMetadata && typeof sock.groupMetadata === 'function') {
            parentMetadata = await sock.groupMetadata(parentCommunityId).catch(() => null);
          }
          if (!parentMetadata || parentMetadata.isCommunity !== true) {
            throw new Error('Não consegui confirmar a Comunidade do WhatsApp de destino. Nenhum vínculo foi alterado.');
          }

          transferMutationStarted = true;
          const transfer = await (communityGroupManagerOverride || communityGroupManager).transferCommunityGroup({
            communityId: payment.freeTransferCommunityId,
            identity: {
              ownerJid: payment.ownerJid,
              aliases: payment.ownerAliases || [payment.ownerJid],
            },
            originGroupId: payment.groupId,
            destinationGroupId: targetGroupId,
            groupName: targetMetadata.subject || targetGroupName,
            parentCommunityId,
            parentCommunityName: parentMetadata.subject || community.whatsappCommunityName,
            requestId: payment.requestId,
          });
          if (!transfer.ok) {
            throw new Error('Não foi possível substituir o grupo na assinatura comunitária: ' + transfer.reason + '.');
          }

          // O vínculo foi alterado; não retire o destino mesmo se a reserva exigir reconciliação.
          joinedTargetGroupId = null;
          const completed = await communityRuntime.completeFreeGroupTransfer({
            communityId: payment.freeTransferCommunityId,
            requestId: payment.requestId,
            completedAt: now,
          });
          if (!completed.completed) {
            throw new Error('O grupo foi substituído, mas não consegui registrar o uso do benefício semanal. A solicitação foi mantida para reconciliação.');
          }
          subscription = {
            groupId: targetGroupId,
            groupName: targetMetadata.subject || targetGroupName,
            expiresAt: community.expiresAt,
          };
          invalidateGroupAccessCache(payment.groupId);
          invalidateGroupAccessCache(targetGroupId);
          joinedTargetGroupId = null;
          if (payment.groupId !== targetGroupId && typeof sock.groupLeave === 'function') {
            await sock.groupLeave(payment.groupId).catch(error => {
              console.error('[cobranca] Não foi possível sair do grupo antigo após transferência comunitária:', error.message);
            });
          }
        } else {
          const targetSubscription = await Subscription.findOne({ groupId: targetGroupId });
          if (targetSubscription && targetGroupId !== payment.groupId) {
            throw new Error('O grupo de destino já possui uma assinatura registrada. A transferência foi interrompida.');
          }
          transferMutationStarted = true;
          subscription = await Subscription.findOneAndUpdate(
            { groupId: payment.groupId, ...ownerQuery, status: 'active', expiresAt: { $gt: now } },
            { $set: {
              groupId: targetGroupId,
              groupName: targetGroupName,
              status: 'active',
              reminderForExpiry: null,
              lastPaymentRequestId: payment.requestId,
            } },
            { returnDocument: 'after' }
          );
          if (!subscription) throw new Error('Não encontrei a assinatura de origem para concluir a transferência.');
          invalidateVipSubscriptionCache(payment.groupId);
          invalidateVipSubscriptionCache(targetGroupId);
          joinedTargetGroupId = null;
          if (payment.groupId !== targetGroupId && typeof sock.groupLeave === 'function') {
            await sock.groupLeave(payment.groupId).catch(error => {
              console.error('[cobranca] Não foi possível sair do grupo antigo após transferir:', error.message);
            });
          }
        }
      } else {
        const existing = await Subscription.findOne({ groupId: targetGroupId });
        if (existing && !isBillingRecordOwner(existing, paymentIdentity)) {
          throw new Error('O grupo já está vinculado a outra assinatura.');
        }
        const alreadyRegistered = existing?.lastPaymentRequestId === payment.requestId;
        if (!alreadyRegistered && existing?.status === 'active' && new Date(existing.expiresAt) > now) {
          throw new Error('O grupo já possui uma assinatura ativa.');
        }
        subscription = alreadyRegistered ? existing : await Subscription.findOneAndUpdate(
          {
            groupId: targetGroupId,
            ...ownerQuery,
            $and: [{ $or: [{ status: { $ne: 'active' } }, { expiresAt: { $lte: now } }] }],
          },
          { $set: {
            groupId: targetGroupId,
            groupName: targetGroupName,
            ownerJid: payment.ownerJid,
            ownerAliases: payment.ownerAliases || [],
            ownerPhone: payment.ownerPhone,
            ownerName: payment.ownerName,
            plan: payment.plan,
            amountCents: PLANS[payment.plan].amountCents,
            status: 'active',
            startedAt: existing?.startedAt || now,
            expiresAt: existing?.lastPaymentRequestId === payment.requestId
              ? existing.expiresAt
              : addCalendarMonths(now, payment.durationMonths || 1),
            reminderForExpiry: null,
            lastPaymentRequestId: payment.requestId,
          } },
          { returnDocument: 'after', upsert: !existing, setDefaultsOnInsert: true }
        );
        if (!subscription) throw new Error('Não consegui registrar a assinatura do grupo.');
        invalidateVipSubscriptionCache(targetGroupId);
        joinedTargetGroupId = null;
      }
    }

    await Payment.updateOne({ _id: payment._id, status: 'processing' }, {
      $set: {
        status: 'approved',
        fulfillmentStatus: 'completed',
        ...(subscription?.groupId ? (payment.kind === 'transfer'
          ? { destinationGroupId: subscription.groupId, destinationGroupName: subscription.groupName || null }
          : { groupId: subscription.groupId, groupName: subscription.groupName || payment.groupName || null }) : {}),
        fulfillmentBlocked: false,
        fulfillmentRetryAllowed: false,
        fulfillmentRetryAt: null,
        reviewedAt: payment.reviewedAt || now,
        reviewedBy: payment.reviewedBy || ADMIN_JID,
      },
    });
    await sock.sendMessage(payment.ownerJid, {
      text: billingCard(payment.freeTransfer === true ? 'TRANSFERÊNCIA GRATUITA CONCLUÍDA' : 'PAGAMENTO CONFIRMADO', [
        '✅ A solicitação *' + payment.requestId + '* foi aprovada.',
        payment.freeTransfer === true
          ? 'A transferência do Tico VIP Comunidade foi concluída sem custo. O benefício poderá ser utilizado novamente após 7 dias.'
          : isMonthly
            ? 'O acesso ao Tico está liberado por ' + formatMonthDuration(payment.durationMonths) + '. Renove antes do vencimento.'
            : 'A transferência para o novo grupo foi concluída.',
        subscription?.expiresAt ? '📅 Vencimento: *' + new Date(subscription.expiresAt).toLocaleDateString('pt-BR', { timeZone: TZ }) + '*.' : '',
        '',
        'Obrigado por utilizar o Tico Bot! ❤️',
      ].filter(Boolean), '✅'),
    }).catch(() => {});
    await sendAdminBillingCard(sock, jid, payment.freeTransfer === true ? 'TRANSFERÊNCIA GRATUITA CONCLUÍDA' : 'PAGAMENTO APROVADO', [
      'Pagamento *' + requestId + '* aprovado.',
      subscription?.groupId ? '👥 Grupo: ' + subscription.groupId : '',
      subscription?.expiresAt ? '📅 Vencimento: ' + new Date(subscription.expiresAt).toLocaleDateString('pt-BR') : '',
    ].filter(Boolean), msg, '✅').catch(() => {});
    return { ok: true };
  } catch (error) {
    if (joinedTargetGroupId && !transferMutationStarted && typeof sock.groupLeave === 'function') {
      await sock.groupLeave(joinedTargetGroupId).catch(() => {});
    }
    if (needsNewInvite && !joinedTargetGroupId) {
      await Payment.updateOne({ _id: payment._id, status: 'processing' }, { $set: {
        status: 'approved', fulfillmentStatus: 'awaiting_invite', fulfillmentBlocked: false, fulfillmentRetryAllowed: false,
        inviteCode: null, inviteLink: null, inviteExpiresAt: null, reviewedAt: payment.reviewedAt || new Date(), reviewedBy: payment.reviewedBy || ADMIN_JID,
      } });
      await sock.sendMessage(payment.ownerJid, { text: billingCard('PAGAMENTO CONFIRMADO - CONVITE NECESSÁRIO', [
        'Seu pagamento foi confirmado. Envie um convite atualizado do grupo original nesta conversa privada. Não faça outro Pix.', 'Pedido: *' + requestId + '*',
      ], '\u26a0\ufe0f') }).catch(() => {});
      await sendAdminBillingCard(sock, jid, 'PAGAMENTO CONFIRMADO', ['Convite precisa ser atualizado pelo titular. Não há nova conferência de Pix.'], msg).catch(() => {});
      return { ok: true, awaitingInvite: true };
    }
    const free = payment.freeTransfer === true;
    // Antes de uma mutação de transferência, a tentativa gratuita pode ser recusada sem consumir o benefício.
    // Após tentativa incerta, mantenha a reserva e solicite reconciliação; nunca repita cegamente.
    const safelyRejected = free && automaticFreeTransfer && !transferMutationStarted;
    const retryAllowed = !free && (payment.kind !== 'transfer' || !transferMutationStarted);
    await Payment.updateOne({ _id: payment._id, status: 'processing' }, {
      $set: safelyRejected
        ? { status: 'rejected', fulfillmentStatus: 'not_required', fulfillmentBlocked: false, fulfillmentRetryAllowed: false, reviewedAt: payment.reviewedAt || new Date(), reviewedBy: payment.reviewedBy || 'automatic_free_transfer' }
        : { status: 'approved', fulfillmentStatus: 'processing', fulfillmentBlocked: true, fulfillmentRetryAllowed: retryAllowed,
            fulfillmentRetryAt: retryAllowed && payment.kind === 'renewal' ? new Date(Date.now() + 5 * 60000) : null,
            reviewedAt: payment.reviewedAt || new Date(), reviewedBy: payment.reviewedBy || (free ? 'automatic_free_transfer' : ADMIN_JID) },
    });
    if (safelyRejected) await getCommunityRuntime(communityRuntimeOverride).releaseFreeGroupTransferReservation({
      communityId: payment.freeTransferCommunityId, requestId,
    }).catch(() => {});
    console.error('[cobranca] Falha ao concluir ativação:', error?.message || 'indisponível');
    await sock.sendMessage(payment.ownerJid, { text: billingCard(
      free ? 'TRANSFERÊNCIA GRATUITA NÃO CONCLUÍDA' : 'PAGAMENTO CONFIRMADO - ATIVAÇÃO PENDENTE', [
        free ? 'A transferência gratuita não foi concluída. Não há cobrança de Pix.' : 'O seu pagamento foi confirmado. Não efetue outro Pix.',
        safelyRejected ? 'O benefício não foi consumido. Corrija o destino e tente novamente.' : 'A conclusão está pendente. O responsável foi informado para verificar a operação.',
        'Pedido: *' + requestId + '*',
      ], '\u26a0\ufe0f') }).catch(() => {});
    await sendAdminBillingCard(sock, jid, 'ATIVAÇÃO NÃO CONCLUÍDA', [
      'Pedido: *' + requestId + '*',
      free ? 'Operação gratuita, sem Pix.' : 'O pagamento já foi confirmado. Não é necessário confirmar a transferência bancária novamente.',
      'Motivo: ' + error.message,
      safelyRejected ? 'Reserva liberada.' : retryAllowed ? 'Retome a ativação após corrigir o impedimento com /retomarativacao ' + requestId + '.' : 'Conferir os vínculos e reconciliar o estado antes de executar qualquer nova mutação.',
    ], msg, '\u26a0\ufe0f').catch(() => {});
    return { ok: false, blocked: !safelyRejected, retryAllowed };
  }
}

async function resumeVerifiedActivation(sock, models, requestId, { msg = null, jid = ADMIN_JID, communityRuntimeOverride = null, communityGroupManagerOverride = null, automatic = false, now = new Date() } = {}) {
  const filter = { requestId, status: 'approved', fulfillmentStatus: 'processing', fulfillmentBlocked: true,
    fulfillmentRetryAllowed: true, reviewedAt: { $ne: null }, freeTransfer: { $ne: true } };
  // Apenas renovação comum usa retentativa em manutenção, com limite e intervalo.
  // Transferências e outras mutações requerem verificação operacional explícita.
  if (automatic) Object.assign(filter, { kind: 'renewal', fulfillmentRetryAt: { $lte: now }, fulfillmentAttempts: { $lt: 3 } });
  const payment = await models.Payment.findOneAndUpdate(filter,
    { $set: { status: 'processing', fulfillmentBlocked: false }, ...(automatic ? { $inc: { fulfillmentAttempts: 1 } } : {}) },
    { returnDocument: 'after' });
  if (!payment) return null;
  return fulfillClaimedPayment(sock, msg, jid, models, payment, communityRuntimeOverride, communityGroupManagerOverride);
}

async function fulfillReservedFreeTransfer(sock, models, identity, requestId, communityRuntimeOverride, communityGroupManagerOverride) {
  const payment = await models.Payment.findOneAndUpdate({
    requestId, ...getOwnerQuery(identity), status: 'pending_review', kind: 'transfer', plan: 'transfer', freeTransfer: true, amountCents: 0,
  }, { $set: { status: 'processing', reviewedAt: new Date(), reviewedBy: 'automatic_free_transfer' } }, { returnDocument: 'after' });
  if (!payment) return { ok: false, blocked: true };
  return fulfillClaimedPayment(sock, null, ADMIN_JID, models, payment, communityRuntimeOverride, communityGroupManagerOverride, { automaticFreeTransfer: true });
}

async function handlePanelAdminAction(sock, action, suppliedRequestId) {
  const requestId = String(suppliedRequestId || '').trim().toUpperCase();
  if (!/^TK-[A-Z0-9]{8}$/.test(requestId)) {
    throw new Error('Código de pagamento inválido.');
  }
  if (!['approve', 'reject', 'resume'].includes(action)) {
    throw new Error('Ação de pagamento inválida.');
  }
  if (!sock || typeof sock.sendMessage !== 'function') {
    throw new Error('O Tico precisa estar conectado para concluir esta operação.');
  }

  const models = getModelSet();
  const existing = await models.Payment.findOne({ requestId }).lean();
  if (!existing) throw new Error('Solicitação de pagamento não encontrada.');
  if (action === 'resume' ? !(existing.status === 'approved' && existing.fulfillmentBlocked && existing.fulfillmentRetryAllowed && existing.reviewedAt) : existing.status !== 'pending_review') {
    throw new Error('Este pagamento não está aguardando conferência. Estado actual: ' + existing.status + '.');
  }

  const commandName = action === 'resume' ? 'retomarativacao' : action === 'approve' ? 'confirmarpagamento' : 'recusarpagamento';
  const command = { name: commandName, args: [requestId], rawArgs: requestId, prefix: '!' };
  const msg = {
    key: { remoteJid: ADMIN_JID, fromMe: true, id: 'TICO-ADMIN-' + requestId },
    messageTimestamp: Math.floor(Date.now() / 1000),
    pushName: 'Painel administrativo do Tico',
    message: { conversation: '!' + commandName + ' ' + requestId },
  };

  // Reutiliza exactamente o fluxo já usado pelo responsável no WhatsApp:
  // validação do estado, entrada no grupo, registo da assinatura e avisos.
  await handleAdminCommand(sock, msg, ADMIN_JID, models, command);
  const updated = await models.Payment.findOne({ requestId }).lean();
  const completed = action !== 'reject'
    ? updated?.status === 'approved'
    : updated?.status === 'rejected';
  if (!completed) {
    throw new Error(action === 'approve'
      ? 'A aprovação não foi concluída. Verifique o convite e o estado do grupo.'
      : 'A recusa não foi concluída. O pedido pode já ter sido analisado.');
  }

  return {
    ok: true,
    requestId,
    status: updated.status,
    fulfillmentStatus: updated.fulfillmentStatus || null,
    fulfillmentBlocked: Boolean(updated.fulfillmentBlocked),
    groupId: updated.groupId || null,
  };
}

module.exports = { handleAdminCommand, handlePanelAdminAction, fulfillReservedFreeTransfer, resumeVerifiedActivation };
