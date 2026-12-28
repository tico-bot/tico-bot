'use strict';

const crypto = require('crypto');
const { normalizarJid, extrairNumero } = require('../../../utils/identity/identity');
const { addCalendarMonths } = require('../../../services/tico-vip-comunidade/calendario-assinatura');

const { ADMIN_PHONE, PIX_RANDOM_KEY, PLANS } = require('./config');

function formatMoney(cents) {
  return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function getConfiguredPixKey(plan) {
  if (!PLANS[plan]) return { key: null, reason: 'PLANO_INVALIDO' };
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

function isCommunityOwner(subscription, identity) {
  if (!subscription || !identity) return false;
  const aliases = new Set(identity.aliases || []);
  if (subscription.ownerJid && aliases.has(subscription.ownerJid)) return true;
  return (subscription.ownerAliases || []).some(alias => aliases.has(alias));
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
  if (['suporte', 'support', 'com-suporte', 'com_suporte', 'vip', 'tico-vip', 'tico_vip', 'tico vip'].includes(normalized)) return 'support';
  if (['comunidade', 'community', 'vipcomunidade', 'tico vip comunidade', 'tico-vip-comunidade'].includes(normalized)) return 'community';
  if (['transferencia', 'transfer', 'transferir'].includes(normalized)) return 'transfer';
  return null;
}

function paymentStatusLabel(status, fulfillmentStatus, plan = null) {
  if (plan === 'community' && status === 'approved' && fulfillmentStatus === 'completed') {
    return 'Pagamento confirmado — comunidade ativa';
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
  planFromInput,
  paymentStatusLabel,
};
