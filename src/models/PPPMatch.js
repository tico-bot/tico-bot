'use strict';

const mongoose = require('mongoose');

const pppMatchSchema = new mongoose.Schema({
  grupoId: { type: String, required: true, index: true },
  chave: { type: String, required: true, unique: true },
  participanteA: { type: String, required: true, index: true },
  participanteB: { type: String, required: true, index: true },
  codigoA: { type: String, required: true },
  codigoB: { type: String, required: true },
  ativo: { type: Boolean, default: true, index: true },
}, { timestamps: true, collection: 'ppp_matches' });

pppMatchSchema.index({ grupoId: 1, participanteA: 1, participanteB: 1 }, { unique: true });

module.exports = mongoose.models.PPPMatch ||
  mongoose.model('PPPMatch', pppMatchSchema);
