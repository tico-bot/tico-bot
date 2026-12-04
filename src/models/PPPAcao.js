'use strict';

const mongoose = require('mongoose');

const pppAcaoSchema = new mongoose.Schema({
  grupoId: { type: String, required: true, index: true },
  avaliadorJid: { type: String, required: true, index: true },
  avaliadorAliases: { type: [String], default: [] },
  avaliadorPerfilCodigo: { type: String, default: null, index: true },
  avaliadoJid: { type: String, required: true, index: true },
  perfilCodigo: { type: String, required: true, index: true },
  escolha: { type: String, enum: ['pega', 'pensa', 'passa'], required: true },
}, { timestamps: true, collection: 'ppp_acoes' });

pppAcaoSchema.index(
  { grupoId: 1, avaliadorJid: 1, perfilCodigo: 1 },
  { unique: true }
);
pppAcaoSchema.index({ grupoId: 1, avaliadoJid: 1, escolha: 1 });

module.exports = mongoose.models.PPPAcao ||
  mongoose.model('PPPAcao', pppAcaoSchema);