'use strict';
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  code: { type: String, required: true, unique: true },
  groupId: { type: String, required: true },
  ownerKey: { type: String, required: true },
  recipientKey: { type: String, default: null },
  buyerKey: { type: String, default: null },
  creatureId: { type: String, required: true },
  requestedCreatureId: { type: String, default: null },
  kind: { type: String, enum: ['SALE', 'GIFT', 'SWAP'], required: true },
  price: { type: Number, default: 0, validate: Number.isSafeInteger },
  state: { type: String, enum: ['OPEN', 'SETTLED', 'CANCELLED', 'DECLINED', 'EXPIRED'], default: 'OPEN' },
  requestId: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  settledAt: { type: Date, default: null },
  snapshot: { type: mongoose.Schema.Types.Mixed, required: true },
  requestedSnapshot:{type:mongoose.Schema.Types.Mixed,default:null},
}, { timestamps: true, collection: 'tico_creature_trades' });
schema.index({ groupId: 1, ownerKey: 1, requestId: 1 }, { unique: true });
schema.index({ groupId: 1, state: 1, expiresAt: 1 });
module.exports = mongoose.models.TicoCreatureTrade || mongoose.model('TicoCreatureTrade', schema);
