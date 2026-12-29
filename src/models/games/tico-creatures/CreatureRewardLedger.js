'use strict';

const mongoose = require('mongoose');

const rewardLedgerSchema = new mongoose.Schema({
  rewardId: { type: String, required: true, unique: true, trim: true },
  sourceType: {
    type: String,
    required: true,
    enum: ['TRAINING', 'EXPEDITION', 'MISSION', 'BATTLE', 'ACHIEVEMENT', 'EVENT'],
  },
  sourceId: { type: String, required: true, trim: true },
  rewardType: { type: String, required: true, enum: ['CREATURE_XP'] },
  ownerKey: { type: String, required: true, trim: true, lowercase: true },
  groupId: { type: String, required: true, trim: true, lowercase: true },
  creatureId: { type: String, required: true, trim: true },
  amount: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  periodKey: { type: String, default: null, trim: true },
  trainingFocus: {type:String,enum:[null,"potencia","guarda","mobilidade","equilibrio"],default:null},
  periodSlot: { type: Number, default: null, min: 1, max: 2, validate: Number.isInteger },
  status: {
    type: String,
    required: true,
    enum: ['PENDING', 'APPLIED', 'FAILED_RETRYABLE'],
    default: 'PENDING',
  },
  createdAt: { type: Date, default: Date.now, required: true },
  appliedAt: { type: Date, default: null },
  lastError: { type: String, default: null, maxlength: 500 },
  schemaVersion: { type: Number, default: 1, min: 1 },
}, {
  timestamps: true,
  collection: 'tico_creature_reward_ledger',
});

rewardLedgerSchema.index(
  { sourceType: 1, sourceId: 1, ownerKey: 1, groupId: 1, creatureId: 1, rewardType: 1 },
  { unique: true, name: 'one_reward_per_source_target_type' }
);
rewardLedgerSchema.index(
  { creatureId: 1, sourceType: 1, periodKey: 1, periodSlot: 1 },
  {
    unique: true,
    partialFilterExpression: { sourceType: 'TRAINING' },
    name: 'training_daily_claim_slots',
  }
);
rewardLedgerSchema.index({ownerKey:1,groupId:1,sourceType:1,periodKey:1,periodSlot:1},{unique:true,partialFilterExpression:{sourceType:'BATTLE'},name:'battle_daily_claim_slots'});
rewardLedgerSchema.index({ownerKey:1,groupId:1,sourceType:1,periodKey:1,periodSlot:1},{unique:true,partialFilterExpression:{sourceType:'EXPEDITION'},name:'expedition_daily_claim_slots'});
rewardLedgerSchema.index({ creatureId: 1, status: 1, createdAt: -1 });

module.exports = mongoose.models.TicoCreatureRewardLedger ||
  mongoose.model('TicoCreatureRewardLedger', rewardLedgerSchema);
