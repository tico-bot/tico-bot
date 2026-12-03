'use strict';

const mongoose = require('mongoose');

const pppDenunciaSchema = new mongoose.Schema({
  grupoId: { type: String, required: true, index: true },
  denuncianteJid: { type: String, required: true, index: true },
  denunciadoJid: { type: String, required: true, index: true },
  perfilCodigo: { type: String, required: true },
  motivo: { type: String, required: true, trim: true, maxlength: 300 },
  status: { type: String, enum: ['pendente', 'analisada', 'descartada'], default: 'pendente', index: true },
}, { timestamps: true, collection: 'ppp_denuncias' });

pppDenunciaSchema.index({ denuncianteJid: 1, createdAt: -1 });

module.exports = mongoose.models.PPPDenuncia ||
  mongoose.model('PPPDenuncia', pppDenunciaSchema);
