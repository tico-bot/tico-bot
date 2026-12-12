'use strict';

const mongoose = require('mongoose');

const minasRodadaSchema = new mongoose.Schema({
  idWhatsApp: { type: String, required: true, trim: true, lowercase: true },
  idGrupo: { type: String, required: true, trim: true, lowercase: true },
  requestId: { type: String, required: true, trim: true, lowercase: true },
  activeKey: { type: String, default: null },
  ownerJid: { type: String, default: null, trim: true, lowercase: true },
  aposta: { type: Number, required: true, min: 10, max: 100000 },
  quantidadeMinas: { type: Number, required: true, enum: [3, 5, 8, 12] },
  minas: { type: [Number], required: true, select: false },
  casasAbertas: { type: [Number], default: [] },
  ultimaCasa: { type: Number, default: null, min: 0, max: 24 },
  versao: { type: Number, default: 0, min: 0 },
  multiplicador: { type: Number, default: 1, min: 0 },
  premioPotencial: { type: Number, default: 0, min: 0 },
  saldoAposAposta: { type: Number, default: null, min: 0 },
  saldoFinal: { type: Number, default: null, min: 0 },
  status: {
    type: String,
    enum: ['starting', 'active', 'paying', 'lost', 'cashed_out', 'rejected'],
    default: 'starting',
    required: true,
  },
  erro: { type: String, default: null, maxlength: 180 },
  expiresAt: { type: Date, default: null },
}, { timestamps: true, minimize: false });

minasRodadaSchema.index({ idWhatsApp: 1, requestId: 1 }, { unique: true });
minasRodadaSchema.index(
  { activeKey: 1 },
  { unique: true, partialFilterExpression: { activeKey: { $type: 'string' } } },
);
minasRodadaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
minasRodadaSchema.index({ idWhatsApp: 1, idGrupo: 1, updatedAt: -1 });

module.exports = mongoose.models.MinasRodada
  || mongoose.model('MinasRodada', minasRodadaSchema);
