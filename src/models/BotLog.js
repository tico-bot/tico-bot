'use strict';

const mongoose = require('mongoose');

const BotLogSchema = new mongoose.Schema({
  tipo: {
    type: String,
    enum: ['cmd', 'erro', 'warn', 'info'],
    required: true,
    index: true,
  },
  mensagem: { type: String, required: true, maxlength: 2000 },
  comando: { type: String, default: null, maxlength: 180 },
  detalhe: { type: String, default: null, maxlength: 2000 },
  usuario: { type: String, default: null, maxlength: 120 },
  grupo: { type: String, default: null, maxlength: 120 },
  origem: { type: String, default: 'bot', maxlength: 40 },
  timestamp: { type: Date, default: Date.now },
}, {
  versionKey: false,
  minimize: true,
});

BotLogSchema.index({ timestamp: -1, tipo: 1 });
BotLogSchema.index({ timestamp: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

module.exports = mongoose.models.BotLog || mongoose.model('BotLog', BotLogSchema);
