'use strict';

const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema({
  requestId: { type: String, required: true, unique: true, trim: true },
  ownerJid: { type: String, required: true, trim: true },
  ownerAliases: { type: [String], default: [] },
  ownerPhone: { type: String, default: null, trim: true },
  ownerName: { type: String, default: 'Usuário', trim: true },
  kind: { type: String, enum: ['new', 'renewal', 'transfer', 'community'], required: true },
  plan: { type: String, enum: ['basic', 'support', 'transfer', 'community'], required: true },
  amountCents: {
    type: Number,
    required: true,
    min: 0,
    validate: {
      validator(value) { return value > 0 || (this.kind === 'transfer' && this.freeTransfer === true); },
      message: 'Somente uma transferência gratuita pode ter valor zero.',
    },
  },
  baseAmountCents: { type: Number, default: null, min: 0 },
  discountPercent: { type: Number, default: 0, min: 0, max: 100 },
  discountAmountCents: { type: Number, default: 0, min: 0 },
  originalAmountCents: { type: Number, default: null, min: 1 },
  durationMonths: { type: Number, default: null, min: 1 },
  freeTransfer: { type: Boolean, default: false },
  freeTransferCommunityId: { type: String, default: null, trim: true },
  campaign: { type: String, default: null, trim: true },
  communityId: { type: String, default: null, trim: true },
  instanceId: { type: String, default: null, trim: true },
  status: {
    type: String,
    enum: ['awaiting_payment', 'pending_review', 'processing', 'approved', 'rejected', 'cancelled'],
    default: 'awaiting_payment',
    index: true,
  },
  fulfillmentStatus: {
    type: String,
    enum: ['not_required', 'awaiting_invite', 'processing', 'completed'],
    default: 'not_required',
    index: true,
  },
  groupId: { type: String, default: null, trim: true },
  inviteCode: { type: String, default: null, trim: true },
  inviteLink: { type: String, default: null, trim: true },
  inviteExpiresAt: { type: Date, default: null },
  paymentReportedAt: { type: Date, default: null },
  reviewedAt: { type: Date, default: null },
  reviewedBy: { type: String, default: null },
  rejectionReason: { type: String, default: null, maxlength: 300 },
  cancelledAt: { type: Date, default: null },
}, { timestamps: true, collection: 'ticobillingpayments' });

paymentSchema.index({ ownerJid: 1, status: 1, createdAt: -1 });
paymentSchema.index({ ownerAliases: 1, status: 1, createdAt: -1 });
paymentSchema.index({ communityId: 1, status: 1, createdAt: -1 });
paymentSchema.index({ instanceId: 1, status: 1 });

const inviteIntentSchema = new mongoose.Schema({
  ownerJid: { type: String, required: true, unique: true, trim: true },
  ownerAliases: { type: [String], default: [] },
  ownerPhone: { type: String, default: null, trim: true },
  ownerName: { type: String, default: 'Usuário', trim: true },
  inviteCode: { type: String, required: true, trim: true },
  inviteLink: { type: String, required: true, trim: true },
  inviteExpiresAt: { type: Date, default: null },
  groupId: { type: String, default: null, trim: true },
  groupName: { type: String, default: null, trim: true },
  expiresAt: { type: Date, required: true, index: true },
  consumedAt: { type: Date, default: null },
}, { timestamps: true, collection: 'ticoinviteintents' });

const subscriptionSchema = new mongoose.Schema({
  groupId: { type: String, required: true, unique: true, trim: true },
  groupName: { type: String, default: null, trim: true },
  ownerJid: { type: String, required: true, trim: true },
  ownerAliases: { type: [String], default: [] },
  ownerPhone: { type: String, default: null, trim: true },
  ownerName: { type: String, default: 'Usuário', trim: true },
  plan: { type: String, enum: ['basic', 'support'], required: true },
  amountCents: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['active', 'expired'], default: 'active', index: true },
  startedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true, index: true },
  reminderForExpiry: { type: Date, default: null },
  lastPaymentRequestId: { type: String, default: null },
}, { timestamps: true, collection: 'ticosubscriptions' });

subscriptionSchema.index({ ownerJid: 1, status: 1, expiresAt: 1 });
subscriptionSchema.index({ ownerAliases: 1, status: 1, expiresAt: 1 });

module.exports = {
  Payment: mongoose.models.TicoBillingPayment || mongoose.model('TicoBillingPayment', paymentSchema),
  InviteIntent: mongoose.models.TicoInviteIntent || mongoose.model('TicoInviteIntent', inviteIntentSchema),
  Subscription: mongoose.models.TicoSubscription || mongoose.model('TicoSubscription', subscriptionSchema),
};
