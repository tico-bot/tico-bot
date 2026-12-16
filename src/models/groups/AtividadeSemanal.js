'use strict';

const mongoose = require('mongoose');

const atividadeSemanalSchema = new mongoose.Schema({
  idGrupo: { type: String, required: true, trim: true, lowercase: true },
  idWhatsApp: { type: String, required: true, trim: true, lowercase: true },
  semanaId: { type: String, required: true, trim: true },
  semanaInicio: { type: Date, required: true },
  semanaFim: { type: Date, required: true },
  nome: { type: String, default: null, trim: true },
  mensagens: { type: Number, default: 0, min: 0 },
  violacoesAntiFlood: { type: Number, default: 0, min: 0 },
}, {
  timestamps: true,
  collection: 'atividades_semanais',
});

atividadeSemanalSchema.index(
  { idGrupo: 1, semanaId: 1, idWhatsApp: 1 },
  { unique: true },
);
atividadeSemanalSchema.index({ idGrupo: 1, semanaId: 1, mensagens: -1 });

module.exports = mongoose.models.AtividadeSemanal ||
  mongoose.model('AtividadeSemanal', atividadeSemanalSchema);
