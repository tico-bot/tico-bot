'use strict';
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  group: { type: String, required: true },
  owner: { type: String, required: true },
  reason: { type: String, maxlength: 240 },
  started: Date,
  lastChange: Number,
  recent: [String],
  notified: Date,
  lastNotice: String,
  expires: { type: Date, required: true },
}, { versionKey: false, collection: 'group_afk' });
schema.index({ group: 1, owner: 1 }, { unique: true });
schema.index({ expires: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.models.GroupAfk || mongoose.model('GroupAfk', schema);
