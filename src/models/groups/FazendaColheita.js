'use strict';

const mongoose = require('mongoose');

const fazendaColheitaSchema = new mongoose.Schema({
  idWhatsApp: { type: String, required: true, trim: true, lowercase: true },
  idGrupo: { type: String, required: true, trim: true, lowercase: true },
  plantioId: { type: String, required: true, trim: true },
  requestId: { type: String, required: true, trim: true },
  canteiro: { type: Number, required: true, min: 1, max: 3 },
  culturaKey: { type: String, required: true, trim: true, lowercase: true },
  plantadaEm: { type: Date, required: true },
  colhidaEm: { type: Date, required: true },
  recompensaBase: { type: Number, required: true, min: 0 },
  multiplicador: { type: Number, required: true, min: 0.8, max: 1.2 },
  recompensaBruta: { type: Number, required: true, min: 0 },
  imposto: { type: Number, required: true, min: 0, default: 0 },
  irpf: { type: Number, required: true, min: 0, default: 0 },
  adicional: { type: Number, required: true, min: 0, default: 0 },
  liquido: { type: Number, required: true, min: 0 },
  xp: { type: Number, required: true, min: 0 },
}, { timestamps: true, collection: 'fazendacolheitas' });

// O plantio só pode gerar uma liquidação, mesmo com dois sockets/entregas repetidas.
fazendaColheitaSchema.index({ idGrupo: 1, plantioId: 1 }, { unique: true });
fazendaColheitaSchema.index({ idGrupo: 1, requestId: 1 }, { unique: true });
fazendaColheitaSchema.index({ idGrupo: 1, idWhatsApp: 1, colhidaEm: -1 });

module.exports = mongoose.models.FazendaColheita ||
  mongoose.model('FazendaColheita', fazendaColheitaSchema);
