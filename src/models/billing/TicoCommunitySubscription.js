'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');

const { TICO_VIP_COMUNIDADE } = require('../../config/tico-vip-comunidade');

const groupLinkSchema = new mongoose.Schema({
  groupId: {
    type: String,
    required: true,
    trim: true,
    match: /^[^\s@]+@g\.us$/,
  },
  groupName: { type: String, default: null, trim: true, maxlength: 120 },
  linkedAt: { type: Date, default: Date.now },
}, { _id: false });

const communitySubscriptionSchema = new mongoose.Schema({
  communityId: {
    type: String,
    required: true,
    unique: true,
    default: () => crypto.randomUUID(),
  },
  instanceId: {
    type: String,
    required: true,
    unique: true,
    default: () => 'tico-comunidade-' + crypto.randomUUID(),
  },
  ownerJid: { type: String, required: true, trim: true },
  ownerAliases: { type: [String], default: [] },
  ownerPhone: { type: String, default: null, trim: true },
  ownerName: { type: String, default: 'Responsável', trim: true, maxlength: 100 },
  whatsappCommunityId: { type: String, default: null, trim: true, match: /^[^\s@]+@g\.us$/ },
  whatsappCommunityName: { type: String, default: null, trim: true, maxlength: 120 },
  groups: {
    type: [groupLinkSchema],
    default: [],
    validate: [
      {
        validator: groups => groups.length <= TICO_VIP_COMUNIDADE.maxGroups,
        message: 'O Tico VIP Comunidade permite até 2 grupos vinculados.',
      },
      {
        validator: groups => {
          const ids = groups.map(group => group.groupId);
          return new Set(ids).size === ids.length;
        },
        message: 'Um grupo não pode aparecer duas vezes na mesma comunidade.',
      },
    ],
  },
  dedicatedNumber: { type: String, default: null, trim: true, match: /^\+?[0-9]{8,15}$/ },
  dedicatedJid: { type: String, default: null, trim: true },
  botIdentity: {
    displayName: { type: String, default: null, trim: true, maxlength: 25 },
    profileImageAssetId: { type: String, default: null, trim: true, maxlength: 200 },
    profileImageConfigured: { type: Boolean, default: false },
    profileImageData: {
      type: Buffer,
      default: undefined,
      select: false,
      validate: {
        validator: value => !value || value.length <= 1024 * 1024,
        message: 'A foto personalizada deve ter no máximo 1 MB.',
      },
    },
  },
  status: {
    type: String,
    enum: ['provisioning', 'active', 'suspended', 'expired', 'cancelled'],
    default: 'provisioning',
    index: true,
  },
  amountCents: { type: Number, required: true, default: TICO_VIP_COMUNIDADE.amountCents, min: 1 },
  originalAmountCents: { type: Number, default: TICO_VIP_COMUNIDADE.originalAmountCents, min: 1 },
  durationMonths: { type: Number, required: true, default: TICO_VIP_COMUNIDADE.durationMonths, min: 1 },
  campaign: { type: String, default: TICO_VIP_COMUNIDADE.campaign.code, trim: true },
  startedAt: { type: Date, default: null },
  expiresAt: { type: Date, default: null, index: true },
  reminderForExpiry: { type: Date, default: null },
  lastPaymentRequestId: { type: String, default: null, trim: true, index: true },
  lastFreeGroupTransferAt: { type: Date, default: null },
  lastFreeGroupTransferRequestId: { type: String, default: null, trim: true },
  freeGroupTransferPendingRequestId: { type: String, default: null, trim: true },
  freeGroupTransferReservedAt: { type: Date, default: null },
}, {
  timestamps: true,
  collection: 'ticocommunitysubscriptions',
});

communitySubscriptionSchema.index({ ownerJid: 1, status: 1, expiresAt: 1 });
communitySubscriptionSchema.index({ 'groups.groupId': 1, status: 1 });
communitySubscriptionSchema.index({ 'groups.groupId': 1 }, { unique: true, sparse: true });
communitySubscriptionSchema.index(
  { dedicatedNumber: 1 },
  { unique: true, partialFilterExpression: { dedicatedNumber: { $type: 'string' } } },
);

/**
 * Registra o modelo no segundo banco partilhado pelos números adicionais.
 * No processo principal, exige a conexão secundária explícita. Num processo
 * secundário, a conexão Mongoose padrão já aponta para o segundo banco.
 */
function createTicoCommunitySubscriptionModel(connection) {
  if (!connection || typeof connection.model !== 'function') {
    throw new TypeError('Informe uma conexão MongoDB secundária para o Tico VIP Comunidade.');
  }
  const isSecondaryProcess = String(process.env.TICO_INSTANCE_ROLE || 'primary').trim().toLowerCase() === 'secondary';
  if (connection === mongoose.connection && !isSecondaryProcess) {
    throw new Error('O Tico VIP Comunidade não pode registrar dados na conexão principal.');
  }
  return connection.models.TicoCommunitySubscription ||
    connection.model('TicoCommunitySubscription', communitySubscriptionSchema);
}

module.exports = {
  createTicoCommunitySubscriptionModel,
  communitySubscriptionSchema,
};
