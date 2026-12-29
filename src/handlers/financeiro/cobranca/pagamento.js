'use strict';

const crypto = require('crypto');
const { isIncludedVipGroup } = require('../../../config/tico-vip-groups');
const { TICO_VIP_COMUNIDADE } = require('../../../config/tico-vip-comunidade');
const { parseRenewalArguments, calculatePackagePrice } = require('../../../services/tico-billing/renovacao');

const { ADMIN_JID, PIX_KEY_DISPLAY, PLANS } = require('./config');
const { isAllowedBillingOrder } = require('../../../config/tico-billing-plans');
const {
  formatMoney,
  getConfiguredPixKey,
  formatMonthDuration,
  newRequestId,
  getCommunityRuntime,
  getOwnerQuery,
  planFromInput,
  paymentStatusLabel,
  purchaseScope,
  purchaseScopes,
  withPurchaseLock,
  findConflictingPurchase,
} = require('./utilidades');
const { sendText, billingCard, sendBillingCard, sendIncludedVipGroupNotice } = require('./mensagens');
const { findInviteIntent, findOwnerSubscriptions } = require('./convites');

async function generateCommunityOrderIds() {
  const communityId = 'COM-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  return { communityId, instanceId: 'community-' + communityId.slice(4).toLowerCase() };
}

function buildPaymentRecord(identity, ownerName, values) {
  // Aceita apenas os serviços de grupo do catálogo comercial (nunca moeda virtual).
  if (!isAllowedBillingOrder(values.kind, values.plan)) {
    throw new TypeError('Serviço de cobrança inválido.');
  }
  if (values.freeTransfer === true && (values.plan !== 'transfer' || !values.freeTransferCommunityId)) {
    throw new TypeError('Transferência gratuita inválida.');
  }
  const config = PLANS[values.plan];
  const durationMonths = config.monthly
    ? (values.durationMonths ?? config.durationMonths ?? 1)
    : null;
  const pricing = config.monthly
    ? calculatePackagePrice(config.amountCents, durationMonths)
    : null;
  const isFreeTransfer = values.freeTransfer === true;
  // O valor vem exclusivamente do catálogo e da tabela de descontos central.
  const amountCents = isFreeTransfer ? 0 : pricing?.amountCents ?? config.amountCents;
  const baseAmountCents = pricing?.baseAmountCents ?? null;
  const discountPercent = pricing?.discountPercent ?? 0;
  const discountAmountCents = pricing?.discountAmountCents ?? 0;
  const pix = isFreeTransfer ? { key: null } : getConfiguredPixKey(values.plan);
  if (!isFreeTransfer && !pix.key) return null;

  const requestId = values.requestId || newRequestId();
  const record = {
    requestId,
    ownerJid: identity.ownerJid,
    ownerAliases: identity.aliases,
    ownerPhone: identity.phone,
    ownerName: ownerName || 'Usuário',
    kind: values.kind,
    ...(values.purpose ? { purpose: values.purpose } : {}),
    plan: values.plan,
    amountCents,
    baseAmountCents,
    discountPercent,
    discountAmountCents,
    originalAmountCents: values.originalAmountCents ?? (
      values.plan === 'community'
        ? config.originalAmountCents * durationMonths
        : config.originalAmountCents ?? null
    ),
    durationMonths,
    freeTransfer: isFreeTransfer,
    ...(isFreeTransfer ? { automaticFreeTransfer: true } : {}),
    freeTransferCommunityId: values.freeTransferCommunityId || null,
    campaign: values.campaign ?? config.campaign ?? null,
    communityId: values.communityId || null,
    instanceId: values.instanceId || null,
    status: isFreeTransfer ? 'pending_review' : 'awaiting_payment',
    paymentReportedAt: isFreeTransfer ? new Date() : null,
    groupId: values.groupId || null,
    groupName: values.groupName || null,
    ...(values.destinationGroupId ? { destinationGroupId: values.destinationGroupId, destinationGroupName: values.destinationGroupName || null } : {}),
    ...(purchaseScopes(identity, values).length ? { checkoutScope: purchaseScopes(identity, values) } : {}),
    ...(values.checkoutKey ? { checkoutKey: values.checkoutKey, checkoutFingerprint: values.checkoutFingerprint } : {}),
    ...(values.legalAcceptance ? { legalAcceptance: values.legalAcceptance } : {}),
    inviteCode: values.inviteCode || null,
    inviteLink: values.inviteLink || null,
    inviteExpiresAt: values.inviteExpiresAt || null,
  };

  return { record, pix, config };
}

async function persistPayment(models, identity, ownerName, values) {
  const built = buildPaymentRecord(identity, ownerName, values);
  if (!built) return null;
  const payment = await models.Payment.create(built.record);
  return { ...built, payment };
}

async function createPayment(sock, msg, jid, identity, models, values, prefix, options = {}) {
  let created;
  let duplicate = false;
  try {
    created = await withPurchaseLock(identity, async () => {
      // A contratação comunitária já consulta o pedido pendente no fluxo específico.
      if (values.kind !== 'community' && await findConflictingPurchase(models, identity, values)) {
        duplicate = true;
        return null;
      }
      return persistPayment(models, identity, msg.pushName, values);
    });
  } catch (error) {
    if (error?.code !== 11000 || !error?.keyPattern?.checkoutScope) throw error;
    duplicate = true;
  }
  if (duplicate) {
    await sendBillingCard(sock, jid, 'COBRAN\u00c7A EM ABERTO', [
      'J\u00e1 existe uma solicita\u00e7\u00e3o em andamento para esta contrata\u00e7\u00e3o.',
      'Consulte seus pedidos com *' + prefix + 'statuspagamento*.',
    ], msg, '\u26a0\ufe0f');
    return false;
  }
  if (!created) {
    await sendBillingCard(sock, jid, 'PIX INDISPON\u00cdVEL', [
      'N\u00e3o foi poss\u00edvel identificar a chave Pix para esta solicita\u00e7\u00e3o.',
      'Confira o plano escolhido e fale com o respons\u00e1vel.',
    ], msg, '\u26a0\ufe0f');
    return false;
  }
  const { record, pix, config } = created;
  const { requestId, durationMonths, amountCents, baseAmountCents, discountPercent, discountAmountCents, freeTransfer: isFreeTransfer } = record;

  if (isFreeTransfer) {
    await sendBillingCard(sock, jid, 'TRANSFERÊNCIA GRATUITA INICIADA', [
      'Você tem direito a uma transferência de grupo gratuita.',
      'Pedido: *' + requestId + '*.',
      'Não faça PIX. O Tico vai validar e concluir a transferência automaticamente, sem conferência bancária.',
    ], msg, '\u2705').catch(() => {});
    try {
      await require('./administracao').fulfillReservedFreeTransfer(sock, models, identity, requestId,
        options.communityRuntimeOverride, options.communityGroupManagerOverride);
    } catch {
      // O registro e a reserva já existem. Não libere a reserva em caso de execução incerta.
      await sendBillingCard(sock, jid, 'TRANSFERÊNCIA PENDENTE', [
        'Não foi possível confirmar a conclusão. Consulte o pedido ou fale com o responsável. Não faça PIX.',
      ], msg, '\u26a0\ufe0f').catch(() => {});
    }
    return true;
  }

  const pricingLines = config.monthly ? [
    'Período contratado: *' + formatMonthDuration(durationMonths) + '*.',
    ...(values.plan === 'community' ? [
      'Preço de referência: ' + formatMoney(
        (values.originalAmountCents ?? config.originalAmountCents * durationMonths)
      ) + '.',
      'Subtotal com a promoção mensal vigente: *' + formatMoney(baseAmountCents) + '*.',
    ] : [
      'Subtotal sem desconto: *' + formatMoney(baseAmountCents) + '*.',
    ]),
    ...(discountPercent > 0 ? [
      '🎁 *Você ganhou ' + discountPercent + '% de desconto por antecipar o pagamento!*',
      'Economia efetiva: *' + formatMoney(discountAmountCents) + '*.',
    ] : [
      'Pagamento mensal sem desconto por período.',
    ]),
    'TOTAL A PAGAR: *' + formatMoney(amountCents) + '*.',
  ] : [];

  const paymentLines = [
    '📦 *PLANO E VALOR*',
    'Plano: *' + config.label + '*',
    ...(values.plan === 'community' ? [
      '⭐ *PLANO RECOMENDADO*',
      '🎄 *PROMOÇÃO ESPECIAL DE NATAL*',
      'Mensalidade promocional: *' + formatMoney(config.amountCents) + '* (de ' + formatMoney(config.originalAmountCents) + ').',
      ...pricingLines,
      'Comunidade: *' + values.communityId + '*',
    ] : config.monthly ? [
      ...(values.kind === 'renewal' ? ['Tipo: *Renovação de assinatura*'] : []),
      ...pricingLines,
    ] : [
      'Total: *' + formatMoney(amountCents) + '* — pagamento único.',
    ]),
    '',
    '📲 *CHAVE PIX — ALEATÓRIA*',
    'Tipo de chave: *Aleatória*',
    'Chave: *' + PIX_KEY_DISPLAY + '*',
    'A chave também será enviada em uma mensagem separada para facilitar a cópia.',
    'Antes de confirmar, confira o destinatário e o valor no aplicativo do seu banco.',
    '',
    '✅ *APÓS O PAGAMENTO*',
    'Envie nesta conversa:',
    '*' + prefix + 'paguei ' + requestId + '*',
    'Esse comando apenas encaminha o pedido para conferência; não aprova o pagamento automaticamente.',
    '',
    '⏳ *ANÁLISE E LIBERAÇÃO*',
    'O acesso será liberado após o responsável confirmar o recebimento do PIX e aprovar o pedido.',
    '',
    '🛑 *CANCELAR PEDIDO*',
    'Para cancelar enquanto ainda aguarda pagamento:',
    '*' + prefix + 'cancelarpagamento ' + requestId + '*',
    'Se já realizou o PIX, não use o cancelamento. Fale com o responsável para conferência.',
  ];
  if (values.plan === 'community') {
    paymentLines.push(
      '',
      '📌 *PRÓXIMAS ETAPAS*',
      'Depois da aprovação, o Tico criará a assinatura comunitária e iniciará o processo do número dedicado.',
      'O ID da comunidade é necessário para futuras renovações.',
      'O vínculo dos grupos será realizado pelos comandos de gestão da comunidade.'
    );
  } else if (values.inviteCode) {
    paymentLines.push('', '📎 *CONVITE DO GRUPO*', '✅ O convite já está vinculado a este pedido.');
  } else if (values.kind !== 'transfer') {
    paymentLines.push(
      '',
      '📎 *CONVITE DO GRUPO*',
      'Ainda não enviou o convite? Depois que o pagamento for confirmado, envie o link atualizado do grupo nesta conversa privada para concluirmos a entrada.'
    );
  }
  // Envia a chave Pix isolada para facilitar a cópia no aplicativo do banco.
  await sendText(sock, jid, billingCard('SOLICITAÇÃO DE PAGAMENTO', paymentLines, '💳'), msg);
  // O identificador fica isolado para facilitar a cópia e o uso nos comandos.
  await sendText(sock, jid, requestId, msg);
  try {
    await sendText(sock, jid, pix.key, msg);
  } catch (error) {
    console.warn('[cobranca] Não foi possível enviar a chave Pix separada:', error.message);
  }
  return true;
}

async function handlePaymentChoice(sock, msg, jid, identity, models, command, communityRuntimeOverride = null) {
  const plan = planFromInput(command.args[0]);
  if (plan === 'community') {
    const requested = parseRenewalArguments(command.args.slice(1));
    if (!requested.valid) {
      await sendBillingCard(sock, jid, 'DURAÇÃO INVÁLIDA', [
        'Informe uma duração válida para a nova contratação.',
        'Exemplos: *' + command.prefix + 'pagamento comunidade 2m*, *3m*, *5m* ou *1a*.',
        'Dias precisam ser múltiplos de 30.',
      ], msg, '⚠️');
      return;
    }
    if (requested.subscriptionId) {
      await sendBillingCard(sock, jid, 'USE O COMANDO DE RENOVAÇÃO', [
        'O comando de pagamento é utilizado somente para novas contratações.',
        'Para renovar a comunidade *' + requested.subscriptionId + '*, use:',
        '*' + command.prefix + 'renovar ' + requested.months + 'm ' + requested.subscriptionId + '*.',
      ], msg, '🔁');
      return;
    }
    const durationMonths = requested.months;
    const pricing = calculatePackagePrice(TICO_VIP_COMUNIDADE.amountCents, durationMonths);
    const originalAmountCents = TICO_VIP_COMUNIDADE.originalAmountCents * durationMonths;
    if (!Number.isSafeInteger(originalAmountCents)) {
      await sendBillingCard(sock, jid, 'DURAÇÃO FORA DO LIMITE', [
        'Escolha um período menor para esta contratação.',
      ], msg, '⚠️');
      return;
    }

    const communityRuntime = getCommunityRuntime(communityRuntimeOverride);
    let ownedCommunities = [];
    try {
      ownedCommunities = await communityRuntime.listCommunitySubscriptionsForOwner(identity);
    } catch (error) {
      console.error('[Tico VIP Comunidade] Falha ao consultar contratação existente:', error.message);
      await sendBillingCard(sock, jid, 'CONTRATAÇÃO INDISPONÍVEL', [
        'Não consegui consultar suas assinaturas comunitárias neste momento.',
        'Tente novamente mais tarde para evitar a criação de uma assinatura duplicada.',
      ], msg, '⚠️');
      return;
    }

    if (ownedCommunities.length) {
      const lines = [
        'Já encontrei uma assinatura comunitária vinculada à sua identidade.',
      ];
      for (const community of ownedCommunities) {
        lines.push('', '• *' + community.communityId + '*');
        if (['active', 'expired'].includes(community.status)) {
          lines.push('Renove com: *' + command.prefix + 'renovar ' + community.communityId + '*.');
        } else {
          lines.push('Situação: *' + community.status + '*. Fale com o suporte antes de contratar outra assinatura.');
        }
      }
      lines.push('', 'A contratação cria uma nova comunidade; para estender uma existente, use *' + command.prefix + 'renovar*.');
      await sendBillingCard(sock, jid, 'ASSINATURA COMUNITÁRIA ENCONTRADA', lines, msg, '💎');
      return;
    }

    const { communityId, instanceId } = await generateCommunityOrderIds();
    const pending = await models.Payment.findOne({
      ...getOwnerQuery(identity),
      kind: 'community',
      status: { $in: ['awaiting_payment', 'pending_review', 'processing'] },
    });
    if (pending) {
      await sendBillingCard(sock, jid, 'COBRANÇA COMUNITÁRIA EM ABERTO', [
        'Já existe uma solicitação *' + pending.requestId + '* para sua conta.',
        'Status: *' + paymentStatusLabel(pending.status, pending.fulfillmentStatus, pending.plan) + '*.',
        'Consulte com *' + command.prefix + 'statuspagamento ' + pending.requestId + '*.',
        'Não é necessário gerar outro PIX.',
      ], msg, '⏳');
      return;
    }

    await createPayment(sock, msg, jid, identity, models, {
      kind: 'community',
      plan: 'community',
      communityId,
      instanceId,
      durationMonths,
      amountCents: pricing.amountCents,
      baseAmountCents: pricing.baseAmountCents,
      discountPercent: pricing.discountPercent,
      discountAmountCents: pricing.discountAmountCents,
      originalAmountCents,
      campaign: TICO_VIP_COMUNIDADE.campaign.code,
    }, command.prefix);
    return;
  }

  if (plan !== 'basic' && plan !== 'support') {
    await sendBillingCard(sock, jid, 'ESCOLHA UM SERVIÇO', [
      '🟦 *PLANO BÁSICO* — ' + formatMoney(PLANS.basic.amountCents, { plainSpace: true }) + ' por mês, por grupo.',
      'Contratar: *' + command.prefix + 'pagamento basico*',
      '',
      '👑 *TICO VIP* — ' + formatMoney(PLANS.support.amountCents, { plainSpace: true }) + ' por mês, por grupo.',
      'Contratar: *' + command.prefix + 'pagamento vip*',
      '',
      '💎 *TICO VIP COMUNIDADE* — ' + formatMoney(PLANS.community.amountCents, { plainSpace: true }) + ' por mês, até ' + PLANS.community.maxGroups + ' grupos.',
      '⭐ Plano recomendado — Promoção especial de Natal (de ' + formatMoney(PLANS.community.originalAmountCents, { plainSpace: true }) + ').',
      'Contratar: *' + command.prefix + 'pagamento comunidade*',
      '',
      '🔁 Para renovar qualquer plano, use *' + command.prefix + 'renovar*.',
      '',
      '🔁 *TRANSFERÊNCIA DE GRUPO* — ' + formatMoney(PLANS.transfer.amountCents, { plainSpace: true }) + ', pagamento único.',
      'Solicitar: *' + command.prefix + 'transferirgrupo LINK_DO_NOVO_GRUPO*',
      '',
      'Consulte todos os detalhes em *' + command.prefix + 'planos*.',
    ], msg);
    return;
  }

  const requested = parseRenewalArguments(command.args.slice(1));
  if (!requested.valid) {
    await sendBillingCard(sock, jid, 'DURAÇÃO INVÁLIDA', [
      'Informe uma duração válida para a nova contratação.',
      'Exemplos: *' + command.prefix + 'pagamento ' + command.args[0] + ' 2m*, *3m*, *5m* ou *1a*.',
      'Dias precisam ser múltiplos de 30.',
    ], msg, '⚠️');
    return;
  }
  if (requested.subscriptionId) {
    if (isIncludedVipGroup(requested.subscriptionId)) {
      await sendIncludedVipGroupNotice(sock, jid, msg, command.prefix);
      return;
    }
    await sendBillingCard(sock, jid, 'USE O COMANDO DE RENOVAÇÃO', [
      'O comando de pagamento é utilizado somente para novas contratações.',
      'Para renovar uma assinatura existente, use *' + command.prefix + 'renovar*.',
      'Exemplo: *' + command.prefix + 'renovar ' + requested.months + 'm ' + requested.subscriptionId + '*.',
    ], msg, '🔁');
    return;
  }
  const durationMonths = requested.months;
  const pricing = calculatePackagePrice(PLANS[plan].amountCents, durationMonths);

  const intent = await findInviteIntent(models.InviteIntent, identity);
  if (intent) {
    if (intent.groupId && isIncludedVipGroup(intent.groupId)) {
      await models.InviteIntent.updateOne({ _id: intent._id }, { $set: { consumedAt: new Date() } });
      await sendIncludedVipGroupNotice(sock, jid, msg, command.prefix);
      return;
    }
    const existingSubscription = intent.groupId
      ? await models.Subscription.findOne({
        groupId: intent.groupId,
        ...getOwnerQuery(identity),
      })
      : null;
    if (existingSubscription) {
      await sendBillingCard(sock, jid, 'ASSINATURA JÁ EXISTENTE', [
        'Este grupo já possui um registro de assinatura.',
        'Para renovar ou reativar, use *' + command.prefix + 'renovar*.',
        'Exemplo: *' + command.prefix + 'renovar 2m ' + intent.groupId + '*.',
        'Se a assinatura venceu, envie primeiro um convite atualizado deste grupo.',
      ], msg, '🔁');
      return;
    }

    const created = await createPayment(sock, msg, jid, identity, models, {
      kind: 'new',
      plan,
      durationMonths,
      amountCents: pricing.amountCents,
      baseAmountCents: pricing.baseAmountCents,
      discountPercent: pricing.discountPercent,
      discountAmountCents: pricing.discountAmountCents,
      groupId: intent.groupId || null,
      groupName: intent.groupName || null,
      inviteCode: intent.inviteCode,
      inviteLink: intent.inviteLink,
      inviteExpiresAt: intent.inviteExpiresAt || null,
    }, command.prefix);
    if (created) {
      await models.InviteIntent.updateOne({ _id: intent._id }, { $set: { consumedAt: new Date() } });
    }
    return;
  }

  const subscriptions = await findOwnerSubscriptions(models.Subscription, identity);
  if (subscriptions.length) {
    const lines = [
      'Você já possui uma assinatura Básica ou Tico VIP vinculada à sua identidade.',
      'Para renovar, use o comando *' + command.prefix + 'renovar*.',
    ];
    for (const subscription of subscriptions) {
      lines.push(
        '',
        '• ' + (PLANS[subscription.plan]?.label || subscription.plan),
        'ID: ' + subscription.groupId
      );
    }
    lines.push('', 'Exemplo: *' + command.prefix + 'renovar 2m ID_DO_GRUPO*.');
    await sendBillingCard(sock, jid, 'ASSINATURA ENCONTRADA', lines, msg, '🔁');
    return;
  }

  await createPayment(sock, msg, jid, identity, models, {
    kind: 'new',
    plan,
    durationMonths,
    amountCents: pricing.amountCents,
    baseAmountCents: pricing.baseAmountCents,
    discountPercent: pricing.discountPercent,
    discountAmountCents: pricing.discountAmountCents,
  }, command.prefix);
}

async function reportPayment(models, identity, payment, sock, prefix = '/', notificationTimeoutMs = null) {
  const updated = await models.Payment.findOneAndUpdate(
    { _id: payment._id, ...getOwnerQuery(identity), status: 'awaiting_payment' },
    { $set: { status: 'pending_review', paymentReportedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!updated) return null;
  const notification = notifyReportedPayment(sock, updated, prefix);
  if (notificationTimeoutMs) {
    let timer;
    try { await Promise.race([notification, new Promise(resolve => { timer = setTimeout(resolve, notificationTimeoutMs); })]); }
    finally { clearTimeout(timer); }
  } else await notification;
  return updated;
}

async function notifyReportedPayment(sock, updated, prefix) {
  const adminText = billingCard('PAGAMENTO INFORMADO', [
    '🧾 Pedido: *' + updated.requestId + '*',
    '👤 Cliente: *' + (updated.ownerName || 'Usuário') + '*',
    '📱 Telefone: *' + (updated.ownerPhone || 'Não disponível') + '*',
    '📦 Plano/serviço: *' + PLANS[updated.plan].label + '*',
    '💰 Valor: *' + formatMoney(updated.amountCents) + '*',
    ...(updated.durationMonths ? ['📅 Duração: ' + formatMonthDuration(updated.durationMonths)] : []),
    ...(updated.plan === 'community' ? [
      '🏷️ Preço original: ' + formatMoney(updated.originalAmountCents || PLANS.community.originalAmountCents),

      '🆔 Comunidade: ' + updated.communityId,
    ] : [
      '🗂️ Grupo: ' + (updated.groupId || updated.inviteLink || 'Convite ainda não informado'),
    ]),
    '',
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    '🔎 *PRÓXIMAS AÇÕES*',
    'Consultar: *' + prefix + 'consultarpagamento ' + updated.requestId + '*',
    'Aprovar: *' + prefix + 'confirmarpagamento ' + updated.requestId + '*',
    'Recusar: *' + prefix + 'recusarpagamento ' + updated.requestId + '*',
  ], '🔔', { admin: true });
  if (typeof sock?.sendMessage !== 'function') return false;
  try { await sock.sendMessage(ADMIN_JID, { text: adminText }); return true; }
  catch { console.warn('[cobranca] Notificacao administrativa indisponivel; pedido permanece na fila.'); return false; }

}

async function handlePaidNotice(sock, msg, jid, identity, models, command) {
  const supplied = String(command.args[0] || '').toUpperCase();
  let payment = null;
  if (/^TK-[A-Z0-9]{8}$/.test(supplied)) {
    payment = await models.Payment.findOne({
      requestId: supplied, ...getOwnerQuery(identity), status: 'awaiting_payment',
    });
  } else {
    const plan = planFromInput(supplied);
    if (supplied && !plan) {
      await sendBillingCard(sock, jid, 'SOLICITA\u00c7\u00c3O N\u00c3O ENCONTRADA', [
        'Informe o c\u00f3digo da solicita\u00e7\u00e3o de pagamento (TK-XXXXXXXX).',
        'Consulte seus pedidos com *' + command.prefix + 'statuspagamento*.',
      ], msg);
      return;
    }
    const found = await models.Payment.find({
      ...getOwnerQuery(identity),
      status: 'awaiting_payment',
      ...(plan ? { plan } : {}),
    });
    const rows = Array.isArray(found) ? found : [];
    if (rows.length === 1) payment = rows[0];
    else if (rows.length > 1) {
      await sendBillingCard(sock, jid, 'MAIS DE UMA SOLICITAÇÃO', [
        'Há mais de um pedido aguardando pagamento na sua conta.',
        'Envie o código que aparece no pedido de PIX para identificarmos o pagamento correto.',
        'Exemplo: *' + command.prefix + 'paguei TK-1A2B3C4D*.',
      ], msg, '📌');
      return;
    }
  }

  if (!payment) {
    await sendBillingCard(sock, jid, 'SOLICITAÇÃO NÃO ENCONTRADA', [
      'Não localizei um pedido seu aguardando pagamento com esse código.',
      'Primeiro, gere um pedido com *' + command.prefix + 'pagamento basico* ou *' + command.prefix + 'pagamento vip*.',
    ], msg, '⚠️');
    return;
  }

  const updated = await reportPayment(models, identity, payment, sock, command.prefix);
  if (!updated) {
    await sendBillingCard(sock, jid, 'SOLICITAÇÃO JÁ ENCAMINHADA', [
      'Este pedido já foi encaminhado para análise ou avançou para outra etapa.',
      'Acompanhe o pedido com *' + command.prefix + 'statuspagamento ' + payment.requestId + '*.',
    ], msg, 'ℹ️');
    return;
  }

  await sendBillingCard(sock, jid, 'PAGAMENTO INFORMADO COM SUCESSO', [
    '✅ O pedido *' + updated.requestId + '* foi enviado para a fila de conferência.',
    '',
    '⏳ Aguarde o responsável verificar o recebimento e confirmar manualmente.',
    updated.plan === 'community'
      ? 'A assinatura comunitária e a instância dedicada só serão ativadas após a aprovação.'
      : 'O Tico ainda não foi liberado/adicionado ao grupo. Você receberá uma mensagem após a análise.',
    '',
    '📋 Acompanhe o andamento com *' + command.prefix + 'statuspagamento ' + updated.requestId + '*.',
  ], msg, '✅');
}

async function cancelPendingPayment(models, identity, requestId) {
  return models.Payment.findOneAndUpdate(
    { requestId, ...getOwnerQuery(identity), status: 'awaiting_payment' },
    { $set: { status: 'cancelled', cancelledAt: new Date(), rejectionReason: 'Cancelado pelo próprio solicitante.' } },
    { returnDocument: 'after' }
  );

}

async function handleCancelPayment(sock, msg, jid, identity, models, command) {
  const requestId = String(command.args[0] || '').trim().toUpperCase();
  if (!/^TK-[A-Z0-9]{8}$/.test(requestId)) {
    await sendBillingCard(sock, jid, 'CANCELAR SOLICITAÇÃO', [
      'Informe o código da solicitação que deseja cancelar.',
      'Exemplo: */cancelarpagamento TK-1A2B3C4D*.',
      '',
      'O cancelamento só é permitido enquanto o pedido aguarda pagamento.',
    ], msg, '🛑');
    return;
  }

  const cancelled = await cancelPendingPayment(models, identity, requestId);
  if (cancelled) {
    await sendBillingCard(sock, jid, 'PEDIDO CANCELADO', [
      '✅ A solicitação *' + requestId + '* foi cancelada.',
      'O Tico não encaminhará esse pedido para conferência nem ativará o serviço.',
      '',
      'Caso queira contratar novamente, escolha um plano em */planos*.',
      '',
      '⚠️ Já fez o PIX? Entre em contato com o responsável para conferir o recebimento. O comando de cancelamento não desfaz uma transferência bancária.',
    ], msg, '🛑');
    return;
  }

  const existing = await models.Payment.findOne({ requestId, ...getOwnerQuery(identity) });
  if (!existing) {
    await sendBillingCard(sock, jid, 'SOLICITAÇÃO NÃO ENCONTRADA', [
      'Não localizei um pedido vinculado à sua conta com esse código.',
      'Confira o código e tente novamente.',
    ], msg, '⚠️');
    return;
  }

  if (existing.status === 'cancelled') {
    await sendBillingCard(sock, jid, 'PEDIDO JÁ CANCELADO', [
      'A solicitação *' + requestId + '* já está cancelada.',
    ], msg, 'ℹ️');
    return;
  }

  await sendBillingCard(sock, jid, 'NÃO FOI POSSÍVEL CANCELAR', [
    'O pedido *' + requestId + '* já avançou e não pode mais ser cancelado por este comando.',
    'Status atual: *' + paymentStatusLabel(existing.status, existing.fulfillmentStatus, existing.plan) + '*.',
    'Depois que o pagamento é informado ou entra em análise, o cancelamento precisa ser tratado pelo responsável.',
  ], msg, '⚠️');
}

module.exports = { createPayment, buildPaymentRecord, purchaseScope, generateCommunityOrderIds, persistPayment, reportPayment, cancelPendingPayment, handlePaymentChoice, handlePaidNotice, handleCancelPayment };
