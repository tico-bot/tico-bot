'use strict';

const crypto = require('node:crypto');
const { RELEASE, DOCUMENTS, validateAcceptance, publicReceipt } = require('../../config/tico-legal');
const {
  normalizarJidUsuario,
  resolveIdentityAliases,
} = require('../../utils/identity');
const GrupoConfig = require('../../models/GrupoConfig');
const { PLANS } = require('../../config/tico-billing-plans');
const { isIncludedVipGroup } = require('../../config/tico-vip-groups');
const {
  createGroupPanelAccess,
  validGroupId,
  GroupPanelError,
} = require('../tico-group-panel-access');
const { getPublicCommercialCatalog } = require('./public-catalog');
const { collectOwnerSubscriptions, isSubscriptionActive, renewalValues, transferValues } = require('./subscriptions');
const {
  buildIdentity, getModelSet, getOwnerQuery, getCommunityRuntime,
  getConfiguredPixKey, paymentStatusLabel, findConflictingPurchase, withPurchaseLock,
  OPEN_PURCHASE_FILTER: OPEN, NEW_PURCHASE_FILTER: NEW_PURCHASE, ALL_PURCHASE_FILTER: ALL_PURCHASE,
} = require('../../handlers/financeiro/cobranca/utilidades');
const { extractGroupInviteDetails } = require('../../handlers/financeiro/cobranca/convites');
const {
  persistPayment, generateCommunityOrderIds, reportPayment, cancelPendingPayment,
} = require('../../handlers/financeiro/cobranca/pagamento');

const catalog = getPublicCommercialCatalog();
const purchasable = new Set(catalog.plans.map(p => p.id));
const monthsAllowed = new Set(catalog.plans[0].packages.map(p => p.months));
const fail = (status, message) => { throw new CheckoutError(status, message); };
const hash = values => crypto.createHash('sha256').update(JSON.stringify(values)).digest('hex');
const cleanName = value => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160) || null : null;
const dateValue = value => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

class CheckoutError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

function normalizeOrderInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).some(k => !['plan', 'months', 'groupId', 'inviteLink', 'requestKey', 'legalAcceptance'].includes(k))) {
    fail(400, 'Dados de contratação inválidos.');
  }
  if (!purchasable.has(body.plan) || !monthsAllowed.has(body.months)) fail(400, 'Plano ou período inválido.');
  if (typeof body.requestKey !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(body.requestKey)) {
    fail(400, 'Identificador da solicitação inválido.');
  }
  const groupId = body.groupId == null || body.groupId === '' ? null : body.groupId;
  if (groupId !== null && !validGroupId(groupId)) fail(400, 'Grupo inválido.');
  let invite = null;
  if (body.inviteLink != null && body.inviteLink !== '') {
    if (typeof body.inviteLink !== 'string' || body.inviteLink.length > 300
      || !/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]{8,128}\/?$/i.test(body.inviteLink.trim())) {
      fail(400, 'Informe somente um link de convite HTTPS do WhatsApp válido.');
    }
    invite = extractGroupInviteDetails(body.inviteLink.trim());
    if (!invite) fail(400, 'Convite inválido.');
  }
  if (body.plan === 'community' && (groupId || invite)) {
    fail(400, 'Os grupos do VIP Comunidade são vinculados após a confirmação e configuração do número dedicado.');
  }
  return { plan: body.plan, months: body.months, groupId, invite, requestKey: body.requestKey };
}

function orderDto(payment) {
  const plan = PLANS[payment.plan];
  const status = payment.status;
  const fulfillmentStatus = payment.fulfillmentStatus || 'not_required';
  const awaiting = status === 'awaiting_payment' && payment.amountCents > 0 && payment.freeTransfer !== true;
  const requestId = payment.requestId;
  const pixKey = awaiting ? getConfiguredPixKey(payment.plan).key : null;
  return {
    requestId,
    plan: payment.plan,
    planLabel: plan.label,
    kind: payment.purpose === 'renewal' ? 'renewal' : payment.kind,
    subscriptionId: payment.communityId || payment.freeTransferCommunityId || payment.groupId || null,
    freeTransfer: payment.freeTransfer === true,
    months: payment.kind === 'transfer' ? null : payment.durationMonths || 1,
    amountCents: payment.amountCents,
    baseAmountCents: payment.baseAmountCents ?? payment.amountCents,
    discountPercent: payment.discountPercent || 0,
    discountAmountCents: payment.discountAmountCents || 0,
    status,
    statusLabel: paymentStatusLabel(status, fulfillmentStatus, payment.plan, payment.fulfillmentBlocked, payment.freeTransfer),
    fulfillmentStatus,
    groupId: payment.groupId || null,
    groupName: cleanName(payment.groupName),
    destinationGroupId: payment.destinationGroupId || null,
    destinationGroupName: cleanName(payment.destinationGroupName),
    inviteLinked: Boolean(payment.inviteCode),
    reviewedAt: dateValue(payment.reviewedAt),
    fulfillmentBlocked: Boolean(payment.fulfillmentBlocked),
    canReportPaid: awaiting,
    canCancel: awaiting,
    ...(pixKey ? { pixKey } : {}),
    createdAt: dateValue(payment.createdAt),
    updatedAt: dateValue(payment.updatedAt),
  };
}

function createCheckoutService({
  models: suppliedModels,
  getBotSock,
  resolveAliases = resolveIdentityAliases,
  access: suppliedAccess,
  communityRuntime,
  legalRelease = RELEASE,
} = {}) {
  const models = getModelSet(suppliedModels);
  const access = suppliedAccess || createGroupPanelAccess({
    getBotSock,
    loadConfig: jid => GrupoConfig.findOne({ idGrupo: jid }).lean(),
  });
  let indicesReady;
  async function ensureIndex() {
    // Mongoose waits for unique indexes before the first web write.
    // Failure deliberately prevents order creation, never bypasses idempotency.
    if (typeof models.Payment.init !== 'function') return;
    if (!indicesReady) indicesReady = models.Payment.init().catch(error => {
      indicesReady = null;
      throw error;
    });
    await indicesReady;
  }
  async function identityFor(account) {
    const jid = normalizarJidUsuario(account?.idWhatsApp);
    if (!jid) fail(403, 'Conta sem identidade WhatsApp válida.');
    const aliases = await resolveAliases([jid], { verifiedOnly: true });
    const identity = buildIdentity(jid, aliases);
    if (!identity.ownerJid || !identity.aliases.length) fail(403, 'Conta sem identidade WhatsApp válida.');
    return identity;
  }
  async function authorizeGroup(identity, groupId) {
    let denied;
    for (const alias of identity.aliases) {
      try { return await access.authorize(alias, groupId, 'configure'); }
      catch (error) {
        if (error?.status !== 403) throw error;
        denied = error;
      }
    }
    throw denied || new CheckoutError(403, 'Somente administradores podem contratar para este grupo.');
  }
  async function resolveInvite(sock, invite) {
    if (!sock?.user || typeof sock.groupGetInviteInfo !== 'function') fail(503, 'O Tico está desconectado. Tente novamente para validar o convite.');
    let info;
    try { info = await sock.groupGetInviteInfo(invite.inviteCode); }
    catch { fail(400, 'Não foi possível validar o convite. Use um convite atualizado do grupo.'); }
    const groupId = info?.id || info?.jid;
    if (!validGroupId(groupId)) fail(400, 'Não foi possível validar o convite. Use um convite atualizado do grupo.');
    return { groupId, groupName: cleanName(info?.subject || info?.name), inviteCode: invite.inviteCode, inviteLink: invite.inviteLink };
  }
  async function resolveTarget(identity, input) {
    if (!input.groupId && !input.invite) return {};
    const sock = getBotSock();
    if (!sock?.user) fail(503, 'O Tico está desconectado. Tente novamente para vincular o grupo.');
    if (input.groupId) {
      const authorized = await authorizeGroup(identity, input.groupId);
      const currentSock = authorized.sock;
      let invite = input.invite;
      if (!invite) {
        if (!authorized.botAdmin || typeof currentSock.groupInviteCode !== 'function') {
          fail(409, 'O Tico não pode obter o convite deste grupo. Informe um link de convite atualizado.');
        }
        let code;
        try { code = await currentSock.groupInviteCode(input.groupId); }
        catch { fail(409, 'O Tico não pode obter o convite deste grupo. Informe um link de convite atualizado.'); }
        invite = extractGroupInviteDetails('https://chat.whatsapp.com/' + code);
        if (!invite || !/^[A-Za-z0-9_-]{8,128}$/.test(invite.inviteCode)) fail(409, 'Não foi possível obter o convite do grupo.');
      }
      const target = await resolveInvite(currentSock, invite);
      if (target.groupId !== input.groupId) fail(400, 'O convite não pertence ao grupo selecionado.');
      return { ...target, groupName: cleanName(authorized.metadata?.subject) || target.groupName };
    }
    const target = await resolveInvite(sock, input.invite);
    if (typeof sock.groupFetchAllParticipating !== 'function') fail(503, 'Não foi possível confirmar a situação do grupo.');
    let participating;
    try { participating = await sock.groupFetchAllParticipating(); }
    catch { fail(503, 'Não foi possível confirmar a situação do grupo.'); }
    if (!participating || typeof participating !== 'object') fail(503, 'Não foi possível confirmar a situação do grupo.');
    if (Object.hasOwn(participating, target.groupId)) {
      // Para grupos que o bot já conhece, o link não substitui a autorização.
      const authorized = await authorizeGroup(identity, target.groupId);
      target.groupName = cleanName(authorized.metadata?.subject) || target.groupName;
    }
    // Fora dos grupos participantes, o link válido demonstra posse do convite,
    // não a condição de administrador. Nenhuma tentativa de entrada ocorre aqui.
    return target;
  }
  async function existingOwnerOrder(identity, requestId, includeReceipt = false) {
    const id = String(requestId || '').trim().toUpperCase();
    if (!/^TK-[A-Z0-9]{8}$/.test(id)) fail(404, 'Pedido não encontrado.');
    const query = models.Payment.findOne({ requestId: id, ...ALL_PURCHASE, ...getOwnerQuery(identity) });
    const payment = await (includeReceipt ? query.select('+legalAcceptance') : query);
    if (!payment) fail(404, 'Pedido não encontrado.');
    return payment;
  }
  async function context(account) {
    const identity = await identityFor(account);
    const pending = await models.Payment.find({
      $and: [NEW_PURCHASE, getOwnerQuery(identity), OPEN],
    }).sort({ createdAt: -1 }).limit(20);
    let groups = [];
    let groupsAvailable = false;
    try {
      const discovered = new Map();
      for (const alias of identity.aliases) {
        for (const group of await access.list(alias)) {
          if (group.role !== 'moderator' && group.canConfigure && validGroupId(group.id)) discovered.set(group.id, group);
        }
      }
      const candidates = [...discovered.values()].filter(g => !isIncludedVipGroup(g.id)).slice(0, 100);
      const subscribed = await models.Subscription.find({ groupId: { $in: candidates.map(g => g.id) } });
      const excluded = new Set(subscribed.map(row => row.groupId));
      groups = candidates.filter(g => !excluded.has(g.id)).map(g => ({ id: g.id, name: cleanName(g.name) || 'Grupo sem nome' }));
      groupsAvailable = true;
    } catch {
      // O catálogo e os pedidos são acessíveis mesmo com o WhatsApp desligado.
    }
    return { groups, groupsAvailable, pendingOrders: pending.map(orderDto) };
  }
  function makeReplay(identity, requestKey, fingerprint) {
    const keys = identity.aliases.map(alias => hash([alias, requestKey]));
    return async () => {
      const old = await models.Payment.findOne({ checkoutKey: { $in: keys }, ...getOwnerQuery(identity) });
      if (!old) return null;
      if (old.checkoutFingerprint !== fingerprint) fail(409, 'A mesma solicitação foi usada com outros dados.');
      return { order: orderDto(old), created: false };
    };
  }
  async function persistCheckoutOrder(account, identity, requestKey, fingerprint, values, replay) {
    const duplicate = await findConflictingPurchase(models, identity, values);
    if (duplicate) {
      const retried = await replay();
      if (retried) return retried;
      fail(409, 'Já existe uma contratação, renovação ou transferência em andamento. Consulte seus pedidos.');
    }
    try {
      const saved = await persistPayment(models, identity, cleanName(account.nome || account.username), {
        ...values, checkoutKey: hash([identity.ownerJid, requestKey]), checkoutFingerprint: fingerprint,
      });
      if (!saved?.payment) fail(503, 'Não foi possível gerar a cobrança Pix.');
      return { order: orderDto(saved.payment), created: true };
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const retried = await replay();
      if (retried) return retried;
      fail(409, 'Já existe uma contratação, renovação ou transferência em andamento. Consulte seus pedidos.');
    }
  }
  function checkoutReceipt(body) {
    const outcome = validateAcceptance(body?.legalAcceptance,'checkout',legalRelease);
    if (!outcome.ok) throw new CheckoutError(outcome.status,outcome.error,outcome.code);
    return outcome.receipt;
  }
  async function create(account, body) {
    const input = normalizeOrderInput(body);
    const legalAcceptance = checkoutReceipt(body);
    const identity = await identityFor(account);
    const fingerprint = hash([input.plan, input.months, input.groupId, input.invite?.inviteCode || null]);
    const replay = makeReplay(identity, input.requestKey, fingerprint);
    const previous = await replay();
    if (previous) return previous;
    await ensureIndex();

    const kind = input.plan === 'community' ? 'community' : 'new';
    const target = await resolveTarget(identity, input);
    return withPurchaseLock(identity, async () => {
      const repeated = await replay();
      if (repeated) return repeated;
      if (target.groupId && isIncludedVipGroup(target.groupId)) fail(409, 'Este grupo já possui Tico VIP incluído.');
      if (target.groupId && await models.Subscription.findOne({ groupId: target.groupId })) {
        fail(409, 'Este grupo já possui assinatura registrada. Use a renovação pelo WhatsApp.');
      }
      let community = {};
      if (kind === 'community') {
        const runtime = communityRuntime || getCommunityRuntime();
        let owned;
        try { owned = await runtime.listCommunitySubscriptionsForOwner(identity); }
        catch { fail(503, 'Não foi possível consultar as assinaturas comunitárias. Tente novamente.'); }
        if (owned.length) fail(409, 'Já existe uma assinatura comunitária para sua conta. Use a renovação pelo WhatsApp.');
        community = await generateCommunityOrderIds();
      } else if (!target.groupId && await models.Subscription.findOne(getOwnerQuery(identity))) {
        fail(409, 'Você já possui uma assinatura de grupo. Selecione outro grupo ou renove pelo WhatsApp.');
      }
      return persistCheckoutOrder(account, identity, input.requestKey, fingerprint, { kind, plan: input.plan, durationMonths: input.months, ...target, ...community, ...(legalAcceptance ? {legalAcceptance} : {}) }, replay);
    });
  }
  async function ownerSubscriptions(identity) {
    return collectOwnerSubscriptions(models, identity, communityRuntime || null);
  }
  const statusLabels = { active: 'Ativa', expired: 'Vencida', permanent: 'Permanente', suspended: 'Suspensa', cancelled: 'Cancelada' };
  async function subscriptions(account) {
    const identity = await identityFor(account);
    const owned = await ownerSubscriptions(identity);
    const now = new Date();
    const groupDto = owned.groups.map(sub => {
      const active = isSubscriptionActive(sub, now);
      const status = active ? 'active' : 'expired';
      return { id: sub.groupId, kind: 'group', plan: sub.plan, planLabel: PLANS[sub.plan].label,
        status, statusLabel: statusLabels[status], groupId: sub.groupId, groupName: cleanName(sub.groupName), groups: [],
        amountCents: sub.amountCents, startedAt: dateValue(sub.startedAt), expiresAt: dateValue(sub.expiresAt),
        canRenew: true, canTransfer: active, renewRequiresInvite: !active };
    });
    const communityDto = owned.communities.map(sub => {
      const active = isSubscriptionActive(sub, now);
      const status = ['suspended','cancelled'].includes(sub.status) ? sub.status : active ? 'active' : 'expired';
      return { id: sub.communityId, kind: 'community', plan: 'community', planLabel: PLANS.community.label,
        status, statusLabel: statusLabels[status], groupId: null, groupName: null,
        groups: (sub.groups || []).filter(group => validGroupId(group.groupId)).map(group => ({ id: group.groupId, name: cleanName(group.groupName || group.name) })),
        amountCents: sub.amountCents, startedAt: dateValue(sub.startedAt), expiresAt: dateValue(sub.expiresAt),
        canRenew: ['active','expired'].includes(status), canTransfer: false, renewRequiresInvite: false,
        transferGuidance: 'Para usar a transferência gratuita semanal, envie /transferirgrupo ID_DO_GRUPO_ATUAL LINK_DO_NOVO_GRUPO ao número dedicado da comunidade. O destino precisa pertencer à mesma Comunidade do WhatsApp.' };
    });
    const permanent = owned.permanent.map(group => ({ id: group.groupId, kind: 'permanent', plan: 'support', planLabel: 'Tico VIP permanente',
      status: 'permanent', statusLabel: statusLabels.permanent, groupId: group.groupId, groupName: cleanName(group.name), groups: [],
      amountCents: 0, startedAt: null, expiresAt: null, canRenew: false, canTransfer: false, renewRequiresInvite: false }));
    return { subscriptions: [...groupDto, ...communityDto, ...permanent], communityAvailable: owned.communityAvailable };
  }
  async function history(account, query = {}) {
    const identity = await identityFor(account);
    const validNumber = (value, fallback, max) => {
      if (value === undefined || value === '') return fallback;
      if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value) || Number(value) > max) fail(400, 'Paginação inválida.');
      return Number(value);
    };
    const page = validNumber(query.page, 1, 100000), limit = validNumber(query.limit, 20, 50);
    const status = query.status;
    if (status !== undefined && status !== '' && status !== 'all' && !['awaiting_payment','pending_review','processing','approved','rejected','cancelled'].includes(status)) fail(400, 'Status inválido.');
    const filter = { ...ALL_PURCHASE, ...getOwnerQuery(identity), ...(status && status !== 'all' ? { status } : {}) };
    const [rows, total] = await Promise.all([
      models.Payment.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
      models.Payment.countDocuments(filter),
    ]);
    return { orders: rows.map(orderDto), page, limit, total, hasMore: page * limit < total };
  }
  function parseSubscriptionRequest(body, operation) {
    const fields = operation === 'renewal' ? ['subscriptionId','months','inviteLink','requestKey','legalAcceptance'] : ['subscriptionId','sourceGroupId','inviteLink','requestKey','legalAcceptance'];
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !fields.includes(key))) fail(400, 'Dados da solicitação inválidos.');
    const subscriptionId = body.subscriptionId;
    if (!validGroupId(subscriptionId) && !(typeof subscriptionId === 'string' && /^COM-[A-F0-9]{8}$/.test(subscriptionId))) fail(400, 'Assinatura inválida.');
    const normalized = normalizeOrderInput({ plan: 'basic', months: operation === 'renewal' ? body.months : 1, requestKey: body.requestKey, inviteLink: body.inviteLink });
    if (operation === 'transfer' && !normalized.invite) fail(400, 'Informe um convite de destino válido.');
    const sourceGroupId = body.sourceGroupId || null;
    if (sourceGroupId && !validGroupId(sourceGroupId)) fail(400, 'Grupo de origem inválido.');
    return { ...normalized, subscriptionId, sourceGroupId };
  }
  async function subscriptionRequest(account, body, operation) {
    const input = parseSubscriptionRequest(body, operation);
    const legalAcceptance = checkoutReceipt(body);
    const identity = await identityFor(account);
    const fingerprint = hash([operation, input.subscriptionId, input.months, input.sourceGroupId, input.invite?.inviteCode || null]);
    const replay = makeReplay(identity, input.requestKey, fingerprint);
    const previous = await replay();
    if (previous) return previous;
    await ensureIndex();
    return withPurchaseLock(identity, async () => {
      const repeated = await replay();
      if (repeated) return repeated;
      const owned = await ownerSubscriptions(identity);
      if (owned.permanent.some(g => g.groupId === input.subscriptionId)) fail(409, 'Este acesso é permanente e não pode ser renovado ou transferido.');
      const group = owned.groups.find(g => g.groupId === input.subscriptionId);
      const community = owned.communities.find(c => c.communityId === input.subscriptionId);
      if (!group && !community) {
        if (input.subscriptionId.startsWith('COM-') && !owned.communityAvailable) fail(503, 'Não foi possível consultar suas assinaturas comunitárias. Tente novamente.');
        fail(404, 'Assinatura não encontrada.');
      }
      const now = new Date();
      let values;
      if (operation === 'renewal') {
        if (community) {
          if (input.invite) fail(400, 'A renovação comunitária não utiliza convite de grupo.');
          if (!['active','expired'].includes(community.status)) fail(409, 'Esta comunidade está suspensa ou cancelada. Fale com o responsável.');
          values = renewalValues({ type: 'community', plan: 'community', subscription: community }, input.months, null, now);
        } else {
          let verified = null;
          if (!isSubscriptionActive(group, now)) {
            if (!input.invite) fail(409, 'A assinatura venceu. Informe um convite atualizado do grupo original.');
            verified = await resolveInvite(getBotSock(), input.invite);
            if (verified.groupId !== group.groupId) fail(400, 'O convite não pertence ao grupo original da assinatura.');
          } else if (input.invite) fail(400, 'A assinatura está ativa e não precisa de convite para renovar.');
          values = renewalValues({ type: 'group', plan: group.plan, subscription: group }, input.months, verified, now);
        }
      } else {
        if (community) throw new CheckoutError(409, 'A transferência semanal deve ser feita pelo número dedicado da comunidade no WhatsApp.', 'COMMUNITY_TRANSFER_WHATSAPP');
        if (input.sourceGroupId && input.sourceGroupId !== group.groupId) fail(400, 'O grupo de origem não pertence à assinatura selecionada.');
        if (!isSubscriptionActive(group, now)) fail(409, 'Somente assinaturas ativas podem ser transferidas.');
        const target = await resolveTarget(identity, { invite: input.invite });
        if (target.groupId === group.groupId || isIncludedVipGroup(target.groupId)) fail(409, 'Este grupo não pode ser o destino da transferência.');
        if (await models.Subscription.findOne({ groupId: target.groupId })) fail(409, 'O grupo de destino já possui assinatura registrada.');
        values = transferValues(group, target, now);
      }
      return persistCheckoutOrder(account, identity, input.requestKey, fingerprint, {...values,...(legalAcceptance ? {legalAcceptance} : {})}, replay);
    });
  }
  const renew = (account, body) => subscriptionRequest(account, body, 'renewal');
  const transfer = (account, body) => subscriptionRequest(account, body, 'transfer');
  async function getOrder(account, requestId) {
    const identity = await identityFor(account);
    return orderDto(await existingOwnerOrder(identity, requestId));
  }
  async function getContract(account, requestId) {
    const identity = await identityFor(account);
    const payment = await existingOwnerOrder(identity, requestId, true);
    const order = orderDto(payment);
    const raw = payment.legalAcceptance;
    const receipt = raw && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(raw.version||'') && !raw.version.includes('..') && /^[a-f0-9]{64}$/.test(raw.documentSetHash||'') ? publicReceipt(raw) : null;
    const accepted = new Set([...(receipt?.acceptedDocuments||[]),...(receipt?.acknowledgedDocuments||[])]);
    return {scope:'order-contract',order:{requestId:order.requestId,planLabel:order.planLabel,kind:order.kind,months:order.months,
      amountCents:order.amountCents,statusLabel:order.statusLabel,groupName:order.groupName,destinationGroupName:order.destinationGroupName,createdAt:order.createdAt},
      receipt,documents:receipt?DOCUMENTS.filter(d=>accepted.has(d.id)).map(d=>({id:d.id,href:d.href})):[]};
  }
  async function report(account, requestId) {
    const identity = await identityFor(account);
    let payment = await existingOwnerOrder(identity, requestId);
    if (payment.status === 'awaiting_payment') {
      payment = await reportPayment(models, identity, payment, getBotSock(), '/', 3000)
        || await existingOwnerOrder(identity, requestId);
    }
    if (!['pending_review', 'processing', 'approved'].includes(payment.status)) {
      fail(409, 'Este pedido não pode mais ser encaminhado para conferência.');
    }
    return orderDto(payment);
  }
  async function cancel(account, requestId) {
    const identity = await identityFor(account);
    let payment = await existingOwnerOrder(identity, requestId);
    if (payment.status === 'awaiting_payment') {
      payment = await cancelPendingPayment(models, identity, payment.requestId)
        || await existingOwnerOrder(identity, requestId);
    }
    if (payment.status !== 'cancelled') fail(409, 'O pedido já avançou e não pode mais ser cancelado.');
    return orderDto(payment);
  }
  return { context, create, subscriptions, history, renew, transfer, getOrder, getContract, report, cancel };
}

module.exports = { createCheckoutService, CheckoutError, GroupPanelError, normalizeOrderInput, orderDto };
