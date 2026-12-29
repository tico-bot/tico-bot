'use strict';
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  group: { type: String, required: true, unique: true },
  revision: { type: Number, default: 0 },
  restrictions: { type: [mongoose.Schema.Types.Mixed], default: [] },
  roles: { type: [mongoose.Schema.Types.Mixed], default: [] },
  blocks: { type: [mongoose.Schema.Types.Mixed], default: [] },
  emergency: { type: mongoose.Schema.Types.Mixed, default: null },
  history: { type: [mongoose.Schema.Types.Mixed], default: [] },
}, { timestamps: true, collection: 'group_moderation', bufferCommands: false });
module.exports = mongoose.models.GroupModeration || mongoose.model('GroupModeration', schema);
