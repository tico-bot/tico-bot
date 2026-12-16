'use strict';

const mongoose = require('mongoose');

// Guarda pares LID ↔ PN confirmados na metadata de participantes de grupos.
// Campos PN/LID encontrados apenas no payload de uma mensagem não são uma fonte
// de confiança e não podem criar nem substituir um vínculo nesta coleção.
// A tabela permite resolver números de telefone para o JID @lid usado nas carteiras.
const lidMappingSchema = new mongoose.Schema({
  lid: { type: String, required: true, unique: true, index: true, lowercase: true, trim: true },
  pn:  { type: String, required: true, index: true, lowercase: true, trim: true },
  source: { type: String, enum: ['group_metadata'], default: null },
  verifiedAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = mongoose.models.LidMapping || mongoose.model('LidMapping', lidMappingSchema);