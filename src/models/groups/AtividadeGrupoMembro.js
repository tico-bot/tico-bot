'use strict';

const mongoose = require('mongoose');

const eventoAntiFloodSchema = new mongoose.Schema({
  em: { type: Date, required: true },
  hash: { type: String, default: null },
  figurinha: { type: Boolean, default: false },
}, { _id: false });

const atividadeGrupoMembroSchema = new mongoose.Schema({
  idGrupo: { type: String, required: true, trim: true, lowercase: true },
  idWhatsApp: { type: String, required: true, trim: true, lowercase: true },
  nome: { type: String, default: null, trim: true },
  // O participante só entra na fiscalização após ter um ciclo completo
  // de sete dias, contado a partir desta data.
  vigenciaDesde: { type: Date, required: true, default: Date.now },
  eventosRecentes: { type: [eventoAntiFloodSchema], default: [], select: false },
  antiFloodViolacoes: { type: Number, default: 0, min: 0 },
  ultimaViolacaoAntiFlood: { type: Date, default: null },
}, {
  timestamps: true,
  collection: 'atividade_grupo_membros',
});

atividadeGrupoMembroSchema.index(
  { idGrupo: 1, idWhatsApp: 1 },
  { unique: true },
);

module.exports = mongoose.models.AtividadeGrupoMembro ||
  mongoose.model('AtividadeGrupoMembro', atividadeGrupoMembroSchema);
