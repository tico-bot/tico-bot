'use strict';
const mongoose = require('mongoose');
// Separate from JogoRequest (economic ledger): one bounded, non-monetary match per group.
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  revision: { type: Number, required: true, default: 0 },
  state: { type: mongoose.Schema.Types.Mixed, required: true },
  purgeAt: { type: Date, required: true },
}, { timestamps: true, collection: 'community_games', minimize: false });
schema.index({'state.code':1});
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.models.CommunityGame || mongoose.model('CommunityGame', schema);
