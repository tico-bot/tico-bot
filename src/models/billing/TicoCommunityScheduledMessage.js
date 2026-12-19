'use strict';

const mongoose = require('mongoose');
const { INSTANCE_ID_PATTERN } = require('../../config/tico-runtime-instance');

const scheduledMessageSchema = new mongoose.Schema({
  instanceId: { type: String, required: true, trim: true, maxlength: 80 },
  scheduleId: { type: String, required: true, trim: true, match: /^MSG-[A-F0-9]{8}$/ },
  groupId: { type: String, required: true, trim: true, match: /^[^@\s]+@g\.us$/ },
  message: { type: String, required: true, trim: true, minlength: 1, maxlength: 1000 },
  time: { type: String, required: true, match: /^(?:[01]\d|2[0-3]):[0-5]\d$/ },
  weekdays: {
    type: [Number],
    default: [],
    validate: {
      validator: values => Array.isArray(values) &&
        values.every(value => Number.isInteger(value) && value >= 0 && value <= 6) &&
        new Set(values).size === values.length,
      message: 'Os dias da semana precisam ser únicos e estar entre 0 e 6.',
    },
  },
  timeZone: { type: String, required: true, trim: true, maxlength: 80 },
  activeSlot: { type: Number, min: 1, max: 10, default: undefined },
  status: {
    type: String,
    enum: ['active', 'paused', 'cancelled'],
    default: 'active',
    index: true,
  },
  createdBy: { type: String, required: true, trim: true },
  lastOccurrenceKey: { type: String, default: null },
  lastAttemptAt: { type: Date, default: null },
  lastSentAt: { type: Date, default: null },
  lastError: { type: String, default: null, maxlength: 300 },
  cancelledAt: { type: Date, default: null },
}, {
  timestamps: true,
  collection: 'ticocommunityscheduledmessages',
});

scheduledMessageSchema.index({ scheduleId: 1 }, { unique: true });
scheduledMessageSchema.index({ instanceId: 1, groupId: 1, status: 1 });
scheduledMessageSchema.index(
  { instanceId: 1, groupId: 1, activeSlot: 1 },
  { unique: true, partialFilterExpression: { activeSlot: { $type: 'number' } } },
);
scheduledMessageSchema.index({ instanceId: 1, status: 1, time: 1 });

function createTicoCommunityScheduledMessageModel(connection, instanceId) {
  if (!connection || typeof connection.model !== 'function') {
    throw new TypeError('Informe a conexão MongoDB da instância comunitária.');
  }

  const normalizedInstanceId = String(instanceId || '').trim().toLowerCase();
  if (normalizedInstanceId === 'primary' || !INSTANCE_ID_PATTERN.test(normalizedInstanceId)) {
    throw new TypeError('Informe um instanceId válido para as mensagens programadas.');
  }

  const modelName = 'TicoCommunityScheduledMessage_' + normalizedInstanceId;
  const collectionName = normalizedInstanceId + '__ticocommunityscheduledmessages';
  const existing = connection.models?.[modelName];

  if (existing) {
    if (existing.collection?.name !== collectionName) {
      throw new Error('O modelo de mensagens programadas já está associado a outra coleção.');
    }
    return existing;
  }

  return connection.model(
    modelName,
    scheduledMessageSchema,
    collectionName,
  );
}

module.exports = {
  scheduledMessageSchema,
  createTicoCommunityScheduledMessageModel,
};
