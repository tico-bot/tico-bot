'use strict';

const crypto = require('crypto');
const { normalizarJid, extrairNumero } = require('../../../utils/identity/identity');
const { addCalendarMonths } = require('../../../services/tico-vip-comunidade/calendario-assinatura');

const { ADMIN_PHONE, PIX_RANDOM_KEY, PLANS } = require('./config');

function formatMoney(cents, { plainSpace = false } = {}) {
  const value = (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  return plainSpace ? value.replace(/\u00a0/g, ' ') : value;
}

function getConfiguredPixKey(plan) {
  if (!Object.hasOwn(PLANS, plan)) return { key: null, reason: 'PLANO_INVALIDO' };
  return { key: PIX_RANDOM_KEY, reason: null };
}

function addOneCalendarMonth(value) {
  return addCalendarMonths(value, 1);
}

function formatMonthDuration(months) {
  const count = Number(months) || 1;
  return count + (count === 1 ? ' mês' : ' meses');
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
  return overrides || require('../../../models/billing/TicoBilling');
}

function getCommunityRuntime(overrides = null) {
  if (overrides && typeof overrides.activateCommunitySubscription === 'function' &&
      typeof overrides.getCommunitySubscription === 'function') return overrides;
  return require('../../../services/tico-vip-comunidade/runtime');
}

function isCommunityDatabaseConfigured(runtimeOverride = null) {
  return Boolean(runtimeOverride || String(process.env.TICO_SECONDARY_MONGO_URI || '').trim());
}

function isBillingRecordOwner(record, identity) {
  if (!record || !identity) return false;
  const aliases = new Set(identity.aliases || []);
  if (record.ownerJid && aliases.has(record.ownerJid)) return true;
  return (record.ownerAliases || []).some(alias => aliases.has(alias));
}

function getOwnerQuery(identity) {
  return { $or: [
    { ownerJid: { $in: identity.aliases || [] } },
    { ownerAliases: { $in: identity.aliases || [] } },
  ] };
}

const OPEN_PURCHASE_FILTER = {
  $or: [
    { status: { $in: ['awaiting_payment', 'pending_review', 'processing'] } },
    { status: 'approved', fulfillmentStatus: { $in: ['awaiting_invite', 'processing'] } },
  ],
};
const NEW_PURCHASE_FILTER = { kind: { $in: ['new', 'community'] }, plan: { $in: ['basic', 'support', 'community'] } };
const ALL_PURCHASE_FILTER = { kind: { $in: ['new', 'renewal', 'transfer', 'community'] }, plan: { $in: ['basic', 'support', 'transfer', 'community'] } };

// Serializa duas contratações simultâneas do mesmo titular no processo do bot/API.
// O índice único de escopo também protege pedidos de destino equivalente entre processos.
const purchaseLocks = new Map();
async function withPurchaseLock(identity, work) {
  const keys = [...new Set([identity.ownerJid, ...(identity.aliases || [])].filter(Boolean))];
  const previous = keys.map(key => purchaseLocks.get(key)).filter(Boolean);
  let release;
  const lock = new Promise(resolve => { release = resolve; });
  for (const key of keys) purchaseLocks.set(key, lock);
  try { await Promise.all(previous); return await work(); }
  finally {
    release();
    for (const key of keys) if (purchaseLocks.get(key) === lock) purchaseLocks.delete(key);
  }
}

function purchaseScope(identity, kind, groupId) {
  if (!['new', 'community', 'renewal', 'transfer'].includes(kind) || (['renewal', 'transfer'].includes(kind) && !groupId)) return null;
  const parts = kind === 'community' ? ['community', identity.ownerJid] : groupId ? ['group', groupId] : ['new', identity.ownerJid];
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function purchaseScopes(identity, { kind, groupId, destinationGroupId }) {
  const source = purchaseScope(identity, kind, groupId);
  if (!source) return [];
  return [...new Set([source, ...(kind === 'transfer' && destinationGroupId ? [purchaseScope(identity, 'new', destinationGroupId)] : [])])];
}

async function findConflictingPurchase(models, identity, values) {
  const { kind, groupId, inviteCode, destinationGroupId } = values;
  const scopes = purchaseScopes(identity, values);
  if (!scopes.length || typeof models.Payment?.findOne !== 'function') return null;
  const criteria = scopes.map(checkoutScope => ({ checkoutScope }));
  for (const id of [groupId, destinationGroupId].filter(Boolean)) criteria.push({ groupId: id }, { destinationGroupId: id });
  if (inviteCode) criteria.push({ inviteCode });
  if (kind === 'new' || kind === 'community') {
    criteria.push({ kind, ...getOwnerQuery(identity), ...(kind === 'new' && groupId ? { groupId: null } : {}) });
  }
  return models.Payment.findOne({ $and: [ALL_PURCHASE_FILTER, OPEN_PURCHASE_FILTER, { $or: criteria }] });
}

function planFromInput(value) {
  const normalized = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (['basico', 'basic', 'normal', 'sem-suporte', 'sem_suporte'].includes(normalized)) return 'basic';
  if (['suporte', 'support', 'com-suporte', 'com_suporte', 'vip', 'tico-vip', 'tico_vip', 'tico vip'].includes(normalized)) return 'support';
  if (['comunidade', 'community', 'vipcomunidade', 'tico vip comunidade', 'tico-vip-comunidade'].includes(normalized)) return 'community';
  if (['transferencia', 'transfer', 'transferir'].includes(normalized)) return 'transfer';
  return null;
}

function paymentStatusLabel(status, fulfillmentStatus, plan = null, fulfillmentBlocked = false, freeTransfer = false) {
  if (fulfillmentBlocked) return freeTransfer ? 'Transferência gratuita pendente de conclusão' : 'Pagamento confirmado - ativação pendente';
  if (plan === 'community' && status === 'approved' && fulfillmentStatus === 'completed') {
    return 'Pagamento confirmado — comunidade ativa';
  }
  if (plan === 'community' && status === 'approved' && fulfillmentStatus === 'processing') {
    return 'Pagamento confirmado - aguardando ativa\u00e7\u00e3o da inst\u00e2ncia dedicada';
  }
  if (plan === 'community' && status === 'processing') {
    return 'Pagamento em processamento — ativação comunitária';
  }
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
    cancelled: 'Cancelado pelo usuário',
  })[status] || status || 'Desconhecido';
}

module.exports = {
  formatMoney,
  getConfiguredPixKey,
  addOneCalendarMonth,
  formatMonthDuration,
  parseCommand,
  buildIdentity,
  isAuthorizedAdminSender,
  newRequestId,
  getModelSet,
  getCommunityRuntime,
  isCommunityDatabaseConfigured,
  getOwnerQuery,
  isBillingRecordOwner,
  purchaseScope,
  purchaseScopes,
  withPurchaseLock,
  findConflictingPurchase,
  OPEN_PURCHASE_FILTER,
  NEW_PURCHASE_FILTER,
  ALL_PURCHASE_FILTER,
  planFromInput,
  paymentStatusLabel,
};
