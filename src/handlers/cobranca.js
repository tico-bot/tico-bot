'use strict';

const crypto = require('crypto');
const { normalizarJid, extrairNumero } = require('../utils/identity');

const ADMIN_PHONE = '5565993354137';
const ADMIN_JID = ADMIN_PHONE + '@s.whatsapp.net';
const INVITE_INTENT_TTL_MS = 48 * 60 * 60 * 1000;
const REMINDER_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

const PLANS = Object.freeze({
  basic: { label: 'Básico', amountCents: 499, monthly: true, envKey: 'TICO_PIX_BASIC' },
  support: { label: 'Com suporte', amountCents: 699, monthly: true, envKey: 'TICO_PIX_SUPPORT' },
  transfer: { label: 'Transferência de grupo', amountCents: 199, monthly: false, envKey: 'TICO_PIX_TRANSFER' },
});
const ADMIN_COMMANDS = new Set(['pagamentos', 'confirmarpagamento', 'recusarpagamento', 'mensalidades', 'consultarpagamento']);
const USER_COMMANDS = new Set(['planos', 'pagamento', 'paguei', 'statuspagamento', 'minhamensalidade', 'transferirgrupo']);

function formatMoney(cents) {
  return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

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

function extractPixAmount(payloadInput) {
  const payload = String(payloadInput || '').replace(/\s+/g, '');
  let offset = 0;
  while (offset + 4 <= payload.length) {
    const tag = payload.slice(offset, offset + 2);
    const lengthText = payload.slice(offset + 2, offset + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lengthText)) return null;
    const length = Number(lengthText);
    const start = offset + 4;
    const end = start + length;
    if (end > payload.length) return null;
    const value = payload.slice(start, end);
    if (tag === '54') {
      if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
      return Math.round(Number(value) * 100);
    }
    offset = end;
  }
  return null;
}

function isPixPayloadForAmount(payload, amountCents) {
  return typeof payload === 'string' && payload.trim().length > 0 &&
    extractPixAmount(payload) === Number(amountCents);
}

function getConfiguredPixCode(plan, env = process.env) {
  const config = PLANS[plan];
  if (!config) return { code: null, reason: 'PLANO_INVALIDO' };
  const code = String(env[config.envKey] || '').trim();
  if (!code) return { code: null, reason: 'PIX_NAO_CONFIGURADO' };
  if (!isPixPayloadForAmount(code, config.amountCents)) return { code: null, reason: 'PIX_VALOR_INCORRETO' };
  return { code: code.replace(/\s+/g, ''), reason: null };
}

function addOneCalendarMonth(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError('Data inválida para vencimento.');
  const day = date.getDate();
  const targetMonth = date.getMonth() + 1;
  const lastDay = new Date(date.getFullYear(), targetMonth + 1, 0).getDate();
  date.setDate(1);
  date.setMonth(targetMonth);
  date.setDate(Math.min(day, lastDay));
  return date;
}

function parseCommand(caption, prefixes = ['!', '.', '/', ',', '#']) {
  const text = String(caption || '').trim();
  for (const prefix of prefixes) {
    if (!text.startsWith(prefix)) continue;
    const parts = text.slice(prefix.length).trim().split(/\s+/);
    if (!parts[0]) return null;
    return { prefix, name: parts.shift().toLowerCase(), args: parts, rawArgs: parts.join(' ') };
  }
  return null;
}

function buildIdentity(senderJid, alternateJids = []) {
  const aliases = [...new Set([senderJid, ...alternateJids]
    .filter(value => typeof value === 'string' && value.includes('@'))
    .map(value => normalizarJid(value)).filter(Boolean))];
  const phoneJid = aliases.find(value => value.endsWith('@s.whatsapp.net')) || null;
  return { ownerJid: phoneJid || aliases[0] || null, aliases, phone: phoneJid ? extrairNumero(phoneJid) : null };
}

function isAuthorizedAdminSender({ isPrivate, senderJid, alternateJids = [] }) {
  if (!isPrivate) return false;
  return buildIdentity(senderJid, alternateJids).aliases.some(value =>
    value.endsWith('@s.whatsapp.net') && extrairNumero(value) === ADMIN_PHONE
  );
}

function newRequestId() {
  return 'TK-' + crypto.randomBytes(4).toString('hex').toUpperCase();
}

function getModelSet(overrides) {
  return overrides || require('../models/TicoBilling');
}

function getOwnerQuery(identity) {
  return { $or: [
    { ownerJid: { $in: identity.aliases || [] } },
    { ownerAliases: { $in: identity.aliases || [] } },
  ] };
}

function planFromInput(value) {
  const normalized = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (['basico', 'basic', 'normal', 'sem-suporte', 'sem_suporte'].includes(normalized)) return 'basic';
  if (['suporte', 'support', 'com-suporte', 'com_suporte'].includes(normalized)) return 'support';
  if (['transferencia', 'transfer', 'transferir'].includes(normalized)) return 'transfer';
  return null;
}

function paymentStatusLabel(status, fulfillmentStatus) {
  if (status === 'approved' && fulfillmentStatus === 'awaiting_invite') {
    return 'Pagamento confirmado — aguardando link do grupo';
  }
  if (status === 'approved' && fulfillmentStatus === 'completed') {
    return 'Pagamento confirmado — Tico ativado no grupo';
  }
  return ({
    awaiting_payment: 'Aguardando pagamento',
    pending_review: 'Aguardando conferência manual',
    processing: 'Em processamento',
    approved: 'Aprovado',
    rejected: 'Recusado',
  })[status] || status || 'Desconhecido';
}

function sendText(sock, jid, text, msg) {
  return sock.sendMessage(jid, { text }, msg ? { quoted: msg } : undefined);
}

function inviteResponse(prefix) {
  return [
    '👋 *TICO BOT — ADICIONAR A UM GRUPO*',
    '',
    'Recebi o link de convite! Para adicionar o Tico ao grupo, escolha um dos planos:',
    '',
    '🟦 *PLANO BÁSICO — R$ 4,99 por mês*',
    'Acesso ao Tico no grupo, com renovação mensal.',
    '',
    '🟪 *PLANO COM SUPORTE — R$ 6,99 por mês*',
    'Acesso ao Tico no grupo e atendimento de suporte, com renovação mensal.',
    '',
    '📌 *Como contratar:*',
    '1. Escolha o plano.',
    '2. Envie *' + prefix + 'pagamento basico* ou *' + prefix + 'pagamento suporte*.',
    '3. O Tico informará o PIX e um código de solicitação.',
    '4. Depois de pagar, envie *' + prefix + 'paguei CODIGO*.',
    '5. Aguarde a conferência manual. O Tico só entrará no grupo depois da aprovação.',
    '',
    '🔁 A mensalidade deve ser renovada a cada mês. Consulte com *' + prefix + 'minhamensalidade*.',
    '',
    '💸 *Transferência de grupo:* R$ 1,99 por transferência, cobrada uma única vez. Use *' + prefix + 'transferirgrupo LINK_DO_NOVO_GRUPO*.',
    '',
    '⚠️ O pagamento não é aprovado automaticamente. Aguarde a confirmação do responsável.',
  ].join('\n');
}

async function handleInviteMessage(sock, msg, jid, caption, identity, models, prefix) {
  const inviteCode = extractGroupInviteCode(caption);
  if (!inviteCode || !identity.ownerJid) return false;
  let groupName = null;
  let groupId = null;
  if (typeof sock.groupGetInviteInfo === 'function') {
    try {
      const info = await sock.groupGetInviteInfo(inviteCode);
      groupName = info?.subject || info?.name || null;
      groupId = info?.id || info?.jid || null;
    } catch {}
  }
  const inviteLink = 'https://chat.whatsapp.com/' + inviteCode;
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
      groupId,
      groupName,
      expiresAt: new Date(Date.now() + INVITE_INTENT_TTL_MS),
      consumedAt: null,
    } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  if (models.Payment && typeof models.Payment.findOne === 'function') {
    const paymentAwaitingReview = await models.Payment.findOne({
      ...getOwnerQuery(identity),
      kind: 'new',
      plan: { $in: ['basic', 'support'] },
      status: { $in: ['awaiting_payment', 'pending_review'] },
      inviteCode: null,
    });
    if (paymentAwaitingReview) {
      const attached = await models.Payment.findOneAndUpdate(
        {
          _id: paymentAwaitingReview._id,
          kind: 'new',
          status: { $in: ['awaiting_payment', 'pending_review'] },
          inviteCode: null,
        },
        { $set: { inviteCode, inviteLink, groupId, groupName } },
        { new: true }
      );
      if (attached) {
        if (models.InviteIntent?.updateOne) {
          await models.InviteIntent.updateOne(
            { ownerJid: identity.ownerJid },
            { $set: { consumedAt: new Date(), groupId, groupName } }
          );
        }
        await sendText(sock, jid, '✅ Link do grupo registrado na solicitação *' + attached.requestId + '*. Assim que o responsável confirmar seu pagamento, o Tico entrará automaticamente nesse grupo.', msg);
        return true;
      }
    }
  }

  const activated = await fulfillAwaitingInvite(sock, msg, jid, identity, models, {
    inviteCode,
    inviteLink,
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

  const pending = await models.Payment.findOne({
    ...getOwnerQuery(identity),
    status: 'approved',
    fulfillmentStatus: 'awaiting_invite',
    kind: 'new',
    plan: { $in: ['basic', 'support'] },
  });
  if (!pending) return false;

  const payment = await models.Payment.findOneAndUpdate(
    { _id: pending._id, status: 'approved', fulfillmentStatus: 'awaiting_invite' },
    { $set: { fulfillmentStatus: 'processing' } },
    { new: true }
  );
  if (!payment) {
    await sendText(sock, jid, 'Seu pagamento já está sendo processado para adicionar o Tico. Aguarde alguns instantes.', msg);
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
      amountCents: payment.amountCents,
      status: 'active',
      startedAt: existing?.startedAt || now,
      expiresAt: alreadyRegisteredForPayment ? existing.expiresAt : addOneCalendarMonth(baseDate),
      reminderForExpiry: null,
      lastPaymentRequestId: payment.requestId,
    };

    const subscription = alreadyRegisteredForPayment
      ? existing
      : existing
        ? await models.Subscription.findOneAndUpdate(
          { groupId, ownerJid: payment.ownerJid },
          { $set: subscriptionValues },
          { new: true }
        )
        : await models.Subscription.create(subscriptionValues);
    if (!subscription) throw new Error('Não consegui registrar a assinatura do grupo.');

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
      } },
      { new: true }
    );
    if (!completed) throw new Error('Não consegui marcar a ativação do grupo como concluída.');

    joinedGroupId = null;
    await sock.sendMessage(payment.ownerJid, {
      text: [
        '✅ *PAGAMENTO CONFIRMADO E TICO ADICIONADO!*',
        '',
        'A solicitação *' + payment.requestId + '* foi aprovada.',
        'O Tico entrou automaticamente no grupo *' + (groupName || groupId) + '*.',
        '📦 Plano: *' + PLANS[payment.plan].label + '*',
        '📅 Vencimento: *' + new Date(subscription.expiresAt).toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }) + '*.',
        'Obrigado por utilizar o Tico Bot! ❤️',
      ].join('\n'),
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
    console.error('[cobranca] Falha ao adicionar o Tico após receber o convite:', error);
    await sendText(sock, jid, '⚠️ Recebi o convite, mas não consegui adicionar o Tico ao grupo: ' + error.message + '\nEnvie um link de convite atualizado ou fale com o responsável. Seu pagamento continua confirmado.', msg);
    return true;
  }
}

async function createPayment(sock, msg, jid, identity, models, values, prefix) {
  const config = PLANS[values.plan];
  const pix = getConfiguredPixCode(values.plan);
  if (!pix.code) {
    const message = pix.reason === 'PIX_VALOR_INCORRETO'
      ? '⚠️ O PIX configurado para ' + config.label + ' não corresponde a ' + formatMoney(config.amountCents) + '. Não faça o pagamento com um código de outro valor. O responsável precisa atualizar o código PIX.'
      : '⚠️ O PIX de ' + config.label + ' ainda não foi configurado. Nenhum pagamento deve ser enviado até o responsável cadastrar um código PIX de ' + formatMoney(config.amountCents) + '.';
    await sendText(sock, jid, message, msg);
    return false;
  }

  const requestId = newRequestId();
  await models.Payment.create({
    requestId,
    ownerJid: identity.ownerJid,
    ownerAliases: identity.aliases,
    ownerPhone: identity.phone,
    ownerName: msg.pushName || 'Usuário',
    kind: values.kind,
    plan: values.plan,
    amountCents: config.amountCents,
    status: 'awaiting_payment',
    groupId: values.groupId || null,
    inviteCode: values.inviteCode || null,
    inviteLink: values.inviteLink || null,
  });

  await sendText(sock, jid, [
    '💳 *TICO BOT — SOLICITAÇÃO DE PAGAMENTO*',
    '',
    '🧾 Solicitação: *' + requestId + '*',
    '📦 Serviço: *' + config.label + '*',
    '💰 Valor: *' + formatMoney(config.amountCents) + '*' + (config.monthly ? ' por mês' : ' (pagamento único)'),
    '',
    '*PIX copia e cola:*',
    pix.code,
    '',
    'Após realizar exatamente esse pagamento, envie:',
    '*' + prefix + 'paguei ' + requestId + '*',
    '',
    '⏳ O status ficará aguardando conferência manual. O Tico só será liberado após a confirmação do responsável.',
    values.inviteCode ? '' : '📎 Se ainda não enviou o convite, poderá mandar o link do grupo aqui no privado depois que o pagamento for confirmado.',
  ].filter(Boolean).join('\n'), msg);
  return true;
}

async function handlePaymentChoice(sock, msg, jid, identity, models, command) {
  const plan = planFromInput(command.args[0]);
  if (plan !== 'basic' && plan !== 'support') {
    await sendText(sock, jid, [
      '💳 *PLANOS DO TICO BOT*',
      '',
      '🟦 *Básico:* R$ 4,99 por mês — /pagamento basico',
      '🟪 *Com suporte:* R$ 6,99 por mês — /pagamento suporte',
      '',
      'A transferência entre grupos custa R$ 1,99, uma única vez.',
      'Você pode enviar o link de convite antes de pagar ou, caso ainda não tenha enviado, mandar o link no privado depois que o pagamento for confirmado.',
    ].join('\n'), msg);
    return;
  }

  const intent = await findInviteIntent(models.InviteIntent, identity);
  if (intent) {
    const existingSubscription = intent.groupId
      ? await models.Subscription.findOne({
        groupId: intent.groupId,
        ...getOwnerQuery(identity),
      })
      : null;
    const subscriptionIsActive = existingSubscription?.status === 'active' &&
      new Date(existingSubscription.expiresAt) > new Date();
    const created = await createPayment(sock, msg, jid, identity, models, subscriptionIsActive
      ? { kind: 'renewal', plan, groupId: intent.groupId }
      : { kind: 'new', plan, inviteCode: intent.inviteCode, inviteLink: intent.inviteLink }, command.prefix);
    if (created) {
      await models.InviteIntent.updateOne({ _id: intent._id }, { $set: { consumedAt: new Date() } });
    }
    return;
  }

  const subscriptions = await findOwnerSubscriptions(models.Subscription, identity);
  const groupArg = command.args[1] || null;
  const now = new Date();
  const selected = subscriptions.filter(item =>
    item.status === 'active' &&
    new Date(item.expiresAt) > now &&
    (!groupArg || item.groupId === groupArg)
  );
  if (!selected.length) {
    const expired = subscriptions.some(item =>
      (!groupArg || item.groupId === groupArg) &&
      (item.status !== 'active' || new Date(item.expiresAt) <= now)
    );
    if (expired) {
      await sendText(sock, jid, '⌛ A assinatura desse grupo já venceu e o Tico saiu dele. Envie novamente o link de convite do grupo no privado. Depois, escolha /pagamento basico ou /pagamento suporte para reativar o acesso.', msg);
      return;
    }
    await createPayment(sock, msg, jid, identity, models, {
      kind: 'new',
      plan,
    }, command.prefix);
    return;
  }
  if (selected.length > 1) {
    await sendText(sock, jid, 'Você possui mais de uma assinatura. Consulte /minhamensalidade e informe o JID do grupo no final, por exemplo: /pagamento basico 120363000000000000@g.us.', msg);
    return;
  }

  await createPayment(sock, msg, jid, identity, models, {
    kind: 'renewal', plan, groupId: selected[0].groupId,
  }, command.prefix);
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
    const found = await models.Payment.find({
      ...getOwnerQuery(identity),
      status: 'awaiting_payment',
      ...(plan ? { plan } : {}),
    });
    const rows = Array.isArray(found) ? found : [];
    if (rows.length === 1) payment = rows[0];
    else if (rows.length > 1) {
      await sendText(sock, jid, 'Você tem mais de uma solicitação aguardando pagamento. Informe o código recebido: /paguei TK-1A2B3C4D.', msg);
      return;
    }
  }

  if (!payment) {
    await sendText(sock, jid, 'Não encontrei uma solicitação sua aguardando pagamento. Use /pagamento basico ou /pagamento suporte primeiro.', msg);
    return;
  }

  const updated = await models.Payment.findOneAndUpdate(
    { _id: payment._id, status: 'awaiting_payment' },
    { $set: { status: 'pending_review', paymentReportedAt: new Date() } },
    { new: true }
  );
  if (!updated) {
    await sendText(sock, jid, 'Essa solicitação já foi enviada para conferência ou não está mais aguardando pagamento.', msg);
    return;
  }

  const adminText = [
    '🔔 *TICO BOT — PAGAMENTO INFORMADO*',
    '',
    '🧾 Solicitação: *' + updated.requestId + '*',
    '👤 Cliente: *' + (updated.ownerName || 'Usuário') + '*',
    '📱 Telefone: *' + (updated.ownerPhone || 'Não disponível') + '*',
    '📦 Serviço: *' + PLANS[updated.plan].label + '*',
    '💰 Valor: *' + formatMoney(updated.amountCents) + '*',
    '🗂️ Grupo: ' + (updated.groupId || updated.inviteLink || 'Novo convite não informado'),
    '',
    'Para conferir: /consultarpagamento ' + updated.requestId,
    'Para aprovar: /confirmarpagamento ' + updated.requestId,
    'Para recusar: /recusarpagamento ' + updated.requestId,
  ].join('\n');
  await sock.sendMessage(ADMIN_JID, { text: adminText }).catch(error => {
    console.error('[cobranca] Não foi possível notificar o responsável:', error.message);
  });

  await sendText(sock, jid, [
    '✅ *PAGAMENTO INFORMADO COM SUCESSO*',
    '',
    'Sua solicitação *' + updated.requestId + '* foi encaminhada para conferência.',
    '⏳ Aguarde o responsável verificar o recebimento e confirmar manualmente.',
    'O Tico ainda não foi liberado/adicionado ao grupo. Você receberá uma mensagem após a análise.',
    '',
    'Consulte a situação com /statuspagamento ' + updated.requestId + '.',
  ].join('\n'), msg);
}

async function handlePaymentStatus(sock, msg, jid, identity, models, command) {
  const id = String(command.args[0] || '').toUpperCase();
  const query = { ...getOwnerQuery(identity), ...(id ? { requestId: id } : {}) };
  const result = await models.Payment.find(query);
  const rows = (Array.isArray(result) ? result : [])
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)).slice(0, 10);
  if (!rows.length) {
    await sendText(sock, jid, 'Você ainda não possui solicitações de pagamento registradas.', msg);
    return;
  }
  const lines = ['📋 *SEUS PAGAMENTOS*', ''];
  for (const payment of rows) {
    lines.push(
      '🧾 *' + payment.requestId + '* — ' + paymentStatusLabel(payment.status, payment.fulfillmentStatus),
      '📦 ' + PLANS[payment.plan].label + ' — ' + formatMoney(payment.amountCents),
      '📅 ' + new Date(payment.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' }),
      ''
    );
  }
  await sendText(sock, jid, lines.join('\n'), msg);
}

async function handleMySubscriptions(sock, msg, jid, identity, models) {
  const subscriptions = await findOwnerSubscriptions(models.Subscription, identity);
  if (!subscriptions.length) {
    await sendText(sock, jid, 'Você ainda não possui uma mensalidade registrada no Tico.', msg);
    return;
  }
  subscriptions.sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt));
  const lines = ['📅 *SUAS MENSALIDADES*', ''];
  for (const sub of subscriptions) {
    lines.push(
      '👥 Grupo: *' + (sub.groupName || sub.groupId) + '*',
      '🆔 ID: ' + sub.groupId,
      '📦 Plano: *' + PLANS[sub.plan].label + '*',
      '💰 Valor: ' + formatMoney(sub.amountCents) + ' por mês',
      '📆 Vencimento: *' + new Date(sub.expiresAt).toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }) + '*',
      '📍 Situação: *' + (sub.status === 'active' && new Date(sub.expiresAt) > new Date() ? 'Ativa' : 'Vencida') + '*',
      ''
    );
  }
  lines.push('Para renovar, use /pagamento basico ou /pagamento suporte. Se houver vários grupos, informe o ID do grupo no final do comando.');
  await sendText(sock, jid, lines.join('\n'), msg);
}

async function handleTransferRequest(sock, msg, jid, identity, models, command) {
  let oldGroupId = null;
  let inviteLink = null;
  if (command.args.length === 1) inviteLink = command.args[0];
  else if (command.args.length >= 2) {
    oldGroupId = command.args[0];
    inviteLink = command.args[1];
  }
  const inviteCode = extractGroupInviteCode(inviteLink);
  if (!inviteCode) {
    await sendText(sock, jid, 'Use /transferirgrupo LINK_DO_NOVO_GRUPO. Se possuir mais de uma assinatura, informe também o ID do grupo atual: /transferirgrupo ID_DO_GRUPO_ATUAL LINK_DO_NOVO_GRUPO.', msg);
    return;
  }

  const subscriptions = await findOwnerSubscriptions(models.Subscription, identity);
  const active = subscriptions.filter(item => item.status === 'active' && new Date(item.expiresAt) > new Date());
  if (!oldGroupId && active.length === 1) oldGroupId = active[0].groupId;
  if (!oldGroupId || !active.some(item => item.groupId === oldGroupId)) {
    await sendText(sock, jid, active.length > 1
      ? 'Você possui mais de uma assinatura ativa. Consulte /minhamensalidade e informe o ID do grupo atual.'
      : 'Não encontrei uma assinatura ativa para transferir.', msg);
    return;
  }

  await createPayment(sock, msg, jid, identity, models, {
    kind: 'transfer',
    plan: 'transfer',
    groupId: oldGroupId,
    inviteCode,
    inviteLink: 'https://chat.whatsapp.com/' + inviteCode,
  }, command.prefix);
}

async function handleAdminCommand(sock, msg, jid, models, command) {
  const Payment = models.Payment;
  const Subscription = models.Subscription;
  const requestId = String(command.args[0] || '').toUpperCase();

  if (command.name === 'pagamentos') {
    const result = await Payment.find({ status: 'pending_review' });
    const rows = (Array.isArray(result) ? result : [])
      .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0)).slice(0, 40);
    if (!rows.length) {
      await sendText(sock, jid, '✅ Não há pagamentos aguardando conferência.', msg);
      return;
    }
    const lines = ['🧾 *PAGAMENTOS AGUARDANDO CONFERÊNCIA*', ''];
    for (const payment of rows) {
      lines.push(
        '*' + payment.requestId + '* — ' + (payment.ownerName || 'Usuário'),
        '📱 ' + (payment.ownerPhone || payment.ownerJid),
        '📦 ' + PLANS[payment.plan].label + ' — ' + formatMoney(payment.amountCents),
        '📅 ' + new Date(payment.paymentReportedAt || payment.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' }),
        ''
      );
    }
    lines.push('Use /consultarpagamento ID para ver detalhes.');
    await sendText(sock, jid, lines.join('\n'), msg);
    return;
  }

  if (command.name === 'mensalidades') {
    const result = await Subscription.find({});
    const rows = (Array.isArray(result) ? result : [])
      .sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt)).slice(0, 60);
    if (!rows.length) {
      await sendText(sock, jid, 'Ainda não existem mensalidades cadastradas.', msg);
      return;
    }
    const lines = ['📅 *MENSALIDADES DO TICO*', ''];
    for (const sub of rows) {
      lines.push(
        '👥 *' + (sub.groupName || sub.groupId) + '*',
        '🆔 ' + sub.groupId,
        '👤 ' + (sub.ownerName || sub.ownerJid),
        '📦 ' + PLANS[sub.plan].label + ' — ' + formatMoney(sub.amountCents),
        '📍 ' + (sub.status === 'active' && new Date(sub.expiresAt) > new Date() ? 'Ativa' : 'Vencida') +
          ' · vence em ' + new Date(sub.expiresAt).toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }),
        ''
      );
    }
    await sendText(sock, jid, lines.join('\n'), msg);
    return;
  }

  if (command.name === 'consultarpagamento') {
    if (!requestId) {
      await sendText(sock, jid, 'Informe o código. Exemplo: /consultarpagamento TK-1A2B3C4D.', msg);
      return;
    }
    const payment = await Payment.findOne({ requestId });
    if (!payment) {
      await sendText(sock, jid, 'Solicitação não encontrada.', msg);
      return;
    }
    await sendText(sock, jid, [
      '🔎 *DETALHES DO PAGAMENTO*',
      '',
      '🧾 Código: *' + payment.requestId + '*',
      '👤 Cliente: ' + (payment.ownerName || 'Usuário'),
      '📱 Telefone: ' + (payment.ownerPhone || 'Não disponível'),
      '🆔 Remetente: ' + payment.ownerJid,
      '📦 Serviço: ' + PLANS[payment.plan].label,
      '💰 Valor: ' + formatMoney(payment.amountCents),
      '📍 Status: *' + paymentStatusLabel(payment.status, payment.fulfillmentStatus) + '*',
      '📌 Ativação: ' + (payment.fulfillmentStatus || 'not_required'),
      '👥 Grupo atual: ' + (payment.groupId || 'Não informado'),
      '🔗 Convite: ' + (payment.inviteLink || 'Não informado'),
      '📅 Criado em: ' + new Date(payment.createdAt || Date.now()).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' }),
      '📅 Informado em: ' + (payment.paymentReportedAt ? new Date(payment.paymentReportedAt).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' }) : 'Ainda não informado'),
    ].join('\n'), msg);
    return;
  }

  if (command.name === 'recusarpagamento') {
    if (!requestId) {
      await sendText(sock, jid, 'Informe o código. Exemplo: /recusarpagamento TK-1A2B3C4D.', msg);
      return;
    }
    const payment = await Payment.findOneAndUpdate(
      { requestId, status: 'pending_review' },
      { $set: { status: 'rejected', reviewedAt: new Date(), reviewedBy: ADMIN_JID } },
      { new: true }
    );
    if (!payment) {
      await sendText(sock, jid, 'Não encontrei esse pagamento aguardando conferência.', msg);
      return;
    }
    await sock.sendMessage(payment.ownerJid, {
      text: '❌ Sua solicitação *' + payment.requestId + '* não foi aprovada. Entre em contato com o responsável para verificar o pagamento.',
    }).catch(() => {});
    await sendText(sock, jid, 'Pagamento *' + requestId + '* recusado. O solicitante foi avisado.', msg);
    return;
  }

  if (command.name === 'confirmarpagamento') {
    if (!requestId) {
      await sendText(sock, jid, 'Informe o código. Exemplo: /confirmarpagamento TK-1A2B3C4D.', msg);
      return;
    }
    const payment = await Payment.findOneAndUpdate(
      { requestId, status: 'pending_review' },
      { $set: { status: 'processing' } },
      { new: true }
    );
    if (!payment) {
      await sendText(sock, jid, 'Não encontrei esse pagamento aguardando conferência. Confira o código e o status.', msg);
      return;
    }

    let joinedTargetGroupId = null;
    try {
      const now = new Date();
      const isMonthly = payment.plan === 'basic' || payment.plan === 'support';
      let subscription;

      if (payment.kind === 'new' && !payment.inviteCode) {
        await Payment.updateOne(
          { _id: payment._id, status: 'processing' },
          { $set: {
            status: 'approved',
            fulfillmentStatus: 'awaiting_invite',
            reviewedAt: now,
            reviewedBy: ADMIN_JID,
          } }
        );
        await sock.sendMessage(payment.ownerJid, {
          text: [
            '✅ *PAGAMENTO CONFIRMADO!*',
            '',
            'Sua solicitação *' + payment.requestId + '* foi aprovada.',
            '💰 Recebemos a confirmação do seu pagamento de ' + formatMoney(payment.amountCents) + '.',
            '',
            '📎 Ainda não recebemos o link do grupo.',
            'Envie agora, aqui nesta conversa privada, o link de convite do grupo do WhatsApp (chat.whatsapp.com).',
            'Assim que recebermos o link, o Tico entrará automaticamente no grupo e confirmará a ativação.',
          ].join('\n'),
        }).catch(() => {});
        await sendText(sock, jid, '✅ Pagamento *' + requestId + '* confirmado. O cliente foi avisado de que precisa enviar o link do grupo para o Tico entrar automaticamente.', msg);
        return;
      }

      if (payment.kind === 'renewal') {
        const current = await Subscription.findOne({ groupId: payment.groupId });
        if (!current) throw new Error('A assinatura original não foi encontrada.');
        const base = new Date(current.expiresAt) > now ? current.expiresAt : now;
        subscription = await Subscription.findOneAndUpdate(
          { groupId: payment.groupId },
          { $set: {
            plan: payment.plan,
            amountCents: payment.amountCents,
            status: 'active',
            expiresAt: addOneCalendarMonth(base),
            reminderForExpiry: null,
            ownerJid: payment.ownerJid,
            ownerAliases: payment.ownerAliases || [],
            ownerPhone: payment.ownerPhone,
            ownerName: payment.ownerName,
            lastPaymentRequestId: payment.requestId,
          } },
          { new: true }
        );
        if (!subscription) throw new Error('Não consegui atualizar a assinatura para a renovação.');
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
          throw new Error('Não consegui identificar o grupo pelo convite. Peça ao responsável um link de convite atualizado e tente novamente.');
        }

        if (payment.kind === 'transfer') {
          if (targetGroupId === payment.groupId) {
            throw new Error('O link informado pertence ao mesmo grupo da assinatura atual. Envie o convite de outro grupo.');
          }
          const originSubscription = await Subscription.findOne({
            groupId: payment.groupId,
            status: 'active',
            expiresAt: { $gt: now },
          });
          if (!originSubscription) {
            throw new Error('A assinatura do grupo de origem venceu ou não está ativa. Não é possível transferi-la pelo valor de R$ 1,99.');
          }
          const targetSubscription = await Subscription.findOne({ groupId: targetGroupId });
          if (targetSubscription) {
            throw new Error('O grupo de destino já possui uma assinatura registrada. A transferência foi interrompida.');
          }
        } else {
          const existingSubscription = await Subscription.findOne({ groupId: targetGroupId });
          if (existingSubscription?.status === 'active' &&
              new Date(existingSubscription.expiresAt) > now) {
            throw new Error('O grupo de destino já possui uma assinatura ativa. Para renovar, escolha o plano pela assinatura existente.');
          }
        }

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

        if (payment.kind === 'transfer') {
          const targetSubscription = await Subscription.findOne({ groupId: targetGroupId });
          if (targetSubscription && targetGroupId !== payment.groupId) {
            throw new Error('O grupo de destino já possui uma assinatura registrada. A transferência foi interrompida.');
          }
          subscription = await Subscription.findOneAndUpdate(
            { groupId: payment.groupId },
            { $set: {
              groupId: targetGroupId,
              groupName: targetGroupName,
              status: 'active',
              reminderForExpiry: null,
              lastPaymentRequestId: payment.requestId,
            } },
            { new: true }
          );
          if (!subscription) throw new Error('Não encontrei a assinatura de origem para concluir a transferência.');
          joinedTargetGroupId = null;
          if (payment.groupId !== targetGroupId && typeof sock.groupLeave === 'function') {
            await sock.groupLeave(payment.groupId).catch(error => {
              console.error('[cobranca] Não foi possível sair do grupo antigo após transferir:', error.message);
            });
          }
        } else {
          const existing = await Subscription.findOne({ groupId: targetGroupId });
          if (existing && existing.ownerJid !== payment.ownerJid && existing.status === 'active') {
            throw new Error('O grupo já está vinculado a outra assinatura ativa.');
          }
          subscription = await Subscription.findOneAndUpdate(
            { groupId: targetGroupId },
            { $set: {
              groupName: targetGroupName,
              ownerJid: payment.ownerJid,
              ownerAliases: payment.ownerAliases || [],
              ownerPhone: payment.ownerPhone,
              ownerName: payment.ownerName,
              plan: payment.plan,
              amountCents: payment.amountCents,
              status: 'active',
              startedAt: existing?.startedAt || now,
              expiresAt: addOneCalendarMonth(now),
              reminderForExpiry: null,
              lastPaymentRequestId: payment.requestId,
            }, $setOnInsert: { startedAt: now } },
            { new: true, upsert: true, setDefaultsOnInsert: true }
          );
          if (!subscription) throw new Error('Não consegui registrar a assinatura do grupo.');
          joinedTargetGroupId = null;
        }
      }

      await Payment.updateOne({ _id: payment._id, status: 'processing' }, {
        $set: {
          status: 'approved',
          fulfillmentStatus: 'completed',
          reviewedAt: now,
          reviewedBy: ADMIN_JID,
        },
      });
      await sock.sendMessage(payment.ownerJid, {
        text: [
          '✅ *PAGAMENTO CONFIRMADO!*',
          '',
          'Sua solicitação *' + payment.requestId + '* foi aprovada.',
          isMonthly ? 'O acesso ao Tico está liberado por um mês. Renove antes do vencimento.' : 'A transferência para o novo grupo foi concluída.',
          subscription?.expiresAt ? '📅 Vencimento: *' + new Date(subscription.expiresAt).toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }) + '*.' : '',
          'Obrigado por utilizar o Tico Bot! ❤️',
        ].filter(Boolean).join('\n'),
      }).catch(() => {});
      await sendText(sock, jid, '✅ Pagamento *' + requestId + '* aprovado.' +
        (subscription?.groupId ? '\nGrupo: ' + subscription.groupId : '') +
        (subscription?.expiresAt ? '\nVencimento: ' + new Date(subscription.expiresAt).toLocaleDateString('pt-BR') : ''), msg);
    } catch (error) {
      if (joinedTargetGroupId && typeof sock.groupLeave === 'function') {
        await sock.groupLeave(joinedTargetGroupId).catch(leaveError => {
          console.error('[cobranca] Não foi possível sair do grupo após falha na aprovação:', leaveError.message);
        });
      }
      await Payment.updateOne({ _id: payment._id, status: 'processing' }, {
        $set: { status: 'pending_review' },
      });
      console.error('[cobranca] Falha ao aprovar solicitação:', error);
      await sendText(sock, jid, '⚠️ Não consegui concluir a aprovação: ' + error.message +
        '\nA solicitação voltou para a fila de conferência e não foi marcada como paga.', msg);
    }
  }
}

async function resolveAdminPermission(senderJid, alternateJids, isPrivate) {
  if (!isPrivate) return false;
  if (isAuthorizedAdminSender({ isPrivate, senderJid, alternateJids })) return true;
  const lids = [senderJid, ...alternateJids]
    .filter(value => typeof value === 'string' && value.endsWith('@lid'))
    .map(value => normalizarJid(value)).filter(Boolean);
  if (!lids.length) return false;
  try {
    const LidMapping = require('../models/LidMapping');
    const maps = await LidMapping.find({ lid: { $in: lids } });
    return (Array.isArray(maps) ? maps : []).some(item => {
      const pn = normalizarJid(item.pn);
      return pn?.endsWith('@s.whatsapp.net') && extrairNumero(pn) === ADMIN_PHONE;
    });
  } catch {
    return false;
  }
}

async function handleBillingMessage(sock, msg, options = {}) {
  const {
    jid, caption, senderJid, alternateJids = [], isPrivate, prefixes,
    models: modelOverrides,
  } = options;
  const identity = buildIdentity(senderJid || jid, alternateJids);
  const models = getModelSet(modelOverrides);
  const prefixList = Array.isArray(prefixes) && prefixes.length ? prefixes : ['!', '.', '/', ',', '#'];
  const command = parseCommand(caption, prefixList);
  const prefix = command?.prefix || prefixList[0] || '/';

  if (isPrivate) {
    const handledInvite = await handleInviteMessage(sock, msg, jid, caption, identity, models, prefix);
    if (handledInvite) return true;
  }
  if (!command || (!ADMIN_COMMANDS.has(command.name) && !USER_COMMANDS.has(command.name))) return false;

  if (ADMIN_COMMANDS.has(command.name)) {
    const authorized = await resolveAdminPermission(senderJid || jid, alternateJids, isPrivate);
    if (!authorized) {
      await sendText(sock, jid, isPrivate
        ? '⛔ Este comando administrativo só pode ser utilizado pelo responsável do Tico, no privado.'
        : '🔒 Os comandos administrativos de cobrança só funcionam no privado do responsável pelo Tico.', msg);
      return true;
    }
    await handleAdminCommand(sock, msg, jid, models, command);
    return true;
  }

  if (!isPrivate) {
    await sendText(sock, jid, '🔒 Os comandos de planos e pagamentos devem ser utilizados no privado do Tico.', msg);
    return true;
  }

  if (command.name === 'planos') {
    await sendText(sock, jid, [
      '💳 *PLANOS E VALORES — TICO BOT*',
      '',
      '🟦 *Básico:* R$ 4,99 por mês.',
      '🟪 *Com suporte:* R$ 6,99 por mês.',
      '🔁 *Transferência de grupo:* R$ 1,99 por transferência.',
      '',
      'As mensalidades devem ser renovadas a cada mês. A transferência é cobrada uma única vez.',
      'Para contratar, use /pagamento basico ou /pagamento suporte. Você pode enviar o convite antes de pagar ou depois da confirmação do pagamento.',
      'Depois de pagar, informe com /paguei CODIGO e aguarde a conferência manual.',
    ].join('\n'), msg);
    return true;
  }
  if (command.name === 'pagamento') {
    await handlePaymentChoice(sock, msg, jid, identity, models, command);
    return true;
  }
  if (command.name === 'paguei') {
    await handlePaidNotice(sock, msg, jid, identity, models, command);
    return true;
  }
  if (command.name === 'statuspagamento') {
    await handlePaymentStatus(sock, msg, jid, identity, models, command);
    return true;
  }
  if (command.name === 'minhamensalidade') {
    await handleMySubscriptions(sock, msg, jid, identity, models);
    return true;
  }
  if (command.name === 'transferirgrupo') {
    await handleTransferRequest(sock, msg, jid, identity, models, command);
    return true;
  }
  return false;
}

async function processBillingMaintenance(sock, modelOverrides, now = new Date()) {
  const { Subscription, Payment } = getModelSet(modelOverrides);
  const result = await Subscription.find({ status: 'active' });
  const rows = Array.isArray(result) ? result : [];
  const remindersBefore = new Date(now.getTime() + REMINDER_WINDOW_MS);

  for (const sub of rows) {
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
      }

      const expired = await Subscription.findOneAndUpdate(
        { _id: sub._id, status: 'active', expiresAt: { $lte: now } },
        { $set: { status: 'expired' } },
        { new: true }
      );
      if (!expired) continue;
      await sock.sendMessage(sub.groupId, {
        text: '⌛ *A mensalidade do Tico Bot venceu.* O acesso foi encerrado. Para renovar, o responsável deve chamar o Tico no privado, enviar o convite do grupo e escolher um plano com /pagamento.',
      }).catch(() => {});
      if (typeof sock.groupLeave === 'function') {
        await sock.groupLeave(sub.groupId).catch(error => {
          console.error('[cobranca] Não foi possível sair do grupo após vencimento:', error.message);
        });
      }
      if (sub.ownerJid) {
        await sock.sendMessage(sub.ownerJid, {
          text: '⌛ A mensalidade do grupo ' + (sub.groupName || sub.groupId) +
            ' venceu. Envie novamente o link de convite ao Tico no privado para solicitar a renovação.',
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
        { new: true }
      );
      if (!reminder) continue;
      await sock.sendMessage(sub.groupId, {
        text: '⏰ *A mensalidade do Tico Bot está próxima do vencimento.* O acesso vence em ' +
          expiresAt.toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }) +
          '. Para continuar utilizando o bot, solicite a renovação no privado do Tico.',
      }).catch(() => {});
      if (sub.ownerJid) {
        await sock.sendMessage(sub.ownerJid, {
          text: '⏰ Lembrete: a mensalidade do grupo ' + (sub.groupName || sub.groupId) +
            ' vence em ' + expiresAt.toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' }) + '.',
        }).catch(() => {});
      }
    }
  }
}

module.exports = {
  ADMIN_PHONE, ADMIN_JID, PLANS, ADMIN_COMMANDS, USER_COMMANDS,
  formatMoney, extractGroupInviteCode, extractPixAmount, isPixPayloadForAmount,
  getConfiguredPixCode, addOneCalendarMonth, parseCommand, buildIdentity,
  isAuthorizedAdminSender, planFromInput, paymentStatusLabel,
  handleBillingMessage, processBillingMaintenance,
  _helpers: { inviteResponse, getOwnerQuery, newRequestId, handleInviteMessage },
};
