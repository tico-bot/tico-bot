'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');

const trainingSessionSchema = new mongoose.Schema({
  sessionId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    default: () => crypto.randomUUID(),
  },
  creatureId: { type: String, required: true, trim: true },
  ownerKey: { type: String, required: true, trim: true, lowercase: true },
  groupId: { type: String, required: true, trim: true, lowercase: true },
  focus: {
    type: String,
    required: true,
    enum: ['potencia', 'guarda', 'mobilidade', 'equilibrio'],
  },
  status: {
    type: String,
    required: true,
    enum: ['RUNNING', 'COMPLETED', 'CLAIMED'],
    default: 'RUNNING',
  },
  activeSlot: { type: Boolean, required: true, default: true },
  startedAt: { type: Date, required: true, default: Date.now },
  completesAt: { type: Date, required: true },
  completedAt: { type: Date, default: null },
  claimedAt: { type: Date, default: null },
  rewardId: { type: String, default: null, trim: true },
  schemaVersion: { type: Number, default: 1, min: 1 },
}, {
  timestamps: true,
  collection: 'tico_creature_training_sessions',
});

trainingSessionSchema.index(
  { creatureId: 1 },
  {
    unique: true,
    partialFilterExpression: { activeSlot: true },
    name: 'one_open_training_session_per_creature',
  }
);
trainingSessionSchema.index({ ownerKey: 1, groupId: 1, createdAt: -1 });
trainingSessionSchema.index({ status: 1, completesAt: 1 });

trainingSessionSchema.pre('validate', function () {
  if (this.status === 'CLAIMED' && (!this.claimedAt || !this.rewardId || this.activeSlot !== false)) {
    this.invalidate('claimedAt', 'Um treino resgatado precisa de recompensa e libertar a vaga.');
  }
  if (['RUNNING', 'COMPLETED'].includes(this.status) && this.activeSlot !== true) {
    this.invalidate('activeSlot', 'Um treino ainda não resgatado deve manter a vaga.');
  }
  if (this.completesAt && this.startedAt && this.completesAt <= this.startedAt) {
    this.invalidate('completesAt', 'A conclusão do treino precisa ocorrer depois do início.');
  }
});

module.exports = mongoose.models.TicoCreatureTrainingSession ||
  mongoose.model('TicoCreatureTrainingSession', trainingSessionSchema);
