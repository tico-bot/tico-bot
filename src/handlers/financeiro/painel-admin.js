'use strict';

const { Payment, Subscription } = require('../../models/billing/TicoBilling');
const { TICO_VIP_INCLUDED_GROUPS } = require('../../config/tico-vip-groups');

const PAYMENT_STATUSES = new Set([
  'awaiting_payment', 'pending_review', 'processing', 'approved', 'rejected', 'cancelled',
]);
const PLANS = new Set(['basic', 'support']);
const PAYMENT_KINDS = new Set(['new', 'renewal', 'transfer']);

function clampInteger(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSearch(term, fields) {
  const value = String(term || '').trim().slice(0, 100);
  if (!value) return null;
  const regex = new RegExp(escapeRegex(value), 'i');
  return { $or: fields.map(field => ({ [field]: regex })) };
}

function mergeFilters(...filters) {
  const valid = filters.filter(Boolean);
  return valid.length > 1 ? { $and: valid } : (valid[0] || {});
}

function normalizePageOptions(input = {}) {
  const page = clampInteger(input.page, 1, 1, 100000);
  const limit = clampInteger(input.limit, 20, 1, 50);
  return { page, limit, skip: (page - 1) * limit };
}

function paymentDto(payment) {
  return {
    requestId: payment.requestId,
    ownerName: payment.ownerName || 'Utilizador',
    ownerPhone: payment.ownerPhone || null,
    ownerJid: payment.ownerJid || null,
    plan: payment.plan,
    amountCents: Number(payment.amountCents) || 0,
    kind: payment.kind,
    status: payment.status,
    fulfillmentStatus: payment.fulfillmentStatus || null,
    groupId: payment.groupId || null,
    groupName: payment.groupName || null,
    hasInvite: Boolean(payment.inviteCode || payment.inviteLink),
    createdAt: payment.createdAt || null,
    paymentReportedAt: payment.paymentReportedAt || null,
    reviewedAt: payment.reviewedAt || null,
  };
}

function subscriptionDto(subscription, now = new Date()) {
  const expiresAt = subscription.expiresAt ? new Date(subscription.expiresAt) : null;
  const active = subscription.status === 'active' && expiresAt && expiresAt > now;
  return {
    groupId: subscription.groupId,
    groupName: subscription.groupName || subscription.groupId,
    ownerName: subscription.ownerName || 'Não informado',
    ownerPhone: subscription.ownerPhone || null,
    plan: subscription.plan,
    amountCents: Number(subscription.amountCents) || 0,
    status: active ? 'active' : 'expired',
    active: Boolean(active),
    permanent: false,
    startedAt: subscription.startedAt || null,
    expiresAt: subscription.expiresAt || null,
    updatedAt: subscription.updatedAt || null,
  };
}

async function getOverview(now = new Date()) {
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const weekAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const includedIds = TICO_VIP_INCLUDED_GROUPS.map(group => group.groupId);
  const paidActiveFilter = {
    status: 'active',
    expiresAt: { $gt: now },
    groupId: { $nin: includedIds },
  };

  const [
    pendingPayments,
    awaitingPayments,
    activeSubscriptions,
    activeVipSubscriptions,
    activeBasicSubscriptions,
    expiringSoon,
    expiredSubscriptions,
    monthlyPayments,
  ] = await Promise.all([
    Payment.countDocuments({ status: 'pending_review' }),
    Payment.countDocuments({ status: 'awaiting_payment' }),
    Subscription.countDocuments(paidActiveFilter),
    Subscription.countDocuments({ ...paidActiveFilter, plan: 'support' }),
    Subscription.countDocuments({ ...paidActiveFilter, plan: 'basic' }),
    Subscription.countDocuments({
      ...paidActiveFilter,
      expiresAt: { $gt: now, $lte: weekAhead },
    }),
    Subscription.countDocuments({
      $or: [
        { status: 'expired' },
        { status: 'active', expiresAt: { $lte: now } },
      ],
      groupId: { $nin: includedIds },
    }),
    Payment.find({
      status: 'approved',
      reviewedAt: { $gte: monthStart, $lte: now },
    }).select('amountCents').lean(),
  ]);

  const monthlyRevenueCents = (Array.isArray(monthlyPayments) ? monthlyPayments : [])
    .reduce((total, payment) => total + Math.max(0, Number(payment.amountCents) || 0), 0);

  return {
    generatedAt: now,
    pendingPayments,
    awaitingPayments,
    activeSubscriptions: activeSubscriptions + includedIds.length,
    activeVipSubscriptions: activeVipSubscriptions + includedIds.length,
    activeBasicSubscriptions,
    expiringSoon,
    expiredSubscriptions,
    includedVipGroups: TICO_VIP_INCLUDED_GROUPS.map(({ groupId, name }) => ({ groupId, name })),
    monthlyRevenueCents,
  };
}

async function listPayments(input = {}) {
  const { page, limit, skip } = normalizePageOptions(input);
  const status = String(input.status || 'all');
  const kind = String(input.kind || 'all');
  const filters = [];
  if (status !== 'all' && PAYMENT_STATUSES.has(status)) filters.push({ status });
  if (kind !== 'all' && PAYMENT_KINDS.has(kind)) filters.push({ kind });
  filters.push(buildSearch(input.search, [
    'requestId', 'ownerName', 'ownerPhone', 'ownerJid', 'groupName', 'groupId',
  ]));

  const query = mergeFilters(...filters);
  const [rows, total] = await Promise.all([
    Payment.find(query)
      .select('requestId ownerName ownerPhone ownerJid plan amountCents kind status fulfillmentStatus groupId groupName inviteCode inviteLink createdAt paymentReportedAt reviewedAt')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Payment.countDocuments(query),
  ]);

  return {
    items: (Array.isArray(rows) ? rows : []).map(paymentDto),
    page,
    limit,
    total,
    pages: Math.max(1, Math.ceil(total / limit)),
  };
}

async function listSubscriptions(input = {}, now = new Date()) {
  const { page, limit, skip } = normalizePageOptions(input);
  const status = String(input.status || 'all');
  const plan = String(input.plan || 'all');
  const filters = [];
  if (status === 'active') filters.push({ status: 'active', expiresAt: { $gt: now } });
  if (status === 'expired') {
    filters.push({
      $or: [
        { status: 'expired' },
        { status: 'active', expiresAt: { $lte: now } },
      ],
    });
  }
  if (plan !== 'all' && PLANS.has(plan)) filters.push({ plan });
  filters.push(buildSearch(input.search, [
    'groupId', 'groupName', 'ownerName', 'ownerPhone', 'ownerJid',
  ]));

  const query = mergeFilters(...filters);
  const [rows, total] = await Promise.all([
    Subscription.find(query)
      .select('groupId groupName ownerName ownerPhone plan amountCents status startedAt expiresAt updatedAt')
      .sort({ expiresAt: 1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Subscription.countDocuments(query),
  ]);

  const permanentMatches = TICO_VIP_INCLUDED_GROUPS.filter(group => {
    if (status === 'expired' || plan === 'basic') return false;
    const term = String(input.search || '').trim().toLowerCase();
    return !term || group.name.toLowerCase().includes(term) || group.groupId.toLowerCase().includes(term);
  }).map(group => ({
    groupId: group.groupId,
    groupName: group.name,
    ownerName: 'Acesso incluído pelo Tico',
    ownerPhone: null,
    plan: 'support',
    amountCents: 0,
    status: 'active',
    active: true,
    permanent: true,
    startedAt: null,
    expiresAt: null,
    updatedAt: null,
  }));

  return {
    items: (Array.isArray(rows) ? rows : []).map(row => subscriptionDto(row, now)),
    includedGroups: permanentMatches,
    page,
    limit,
    total,
    pages: Math.max(1, Math.ceil(total / limit)),
  };
}

module.exports = {
  getOverview,
  listPayments,
  listSubscriptions,
  paymentDto,
  subscriptionDto,
};
