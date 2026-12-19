'use strict';

const mongoose = require('mongoose');

const beneficioTrabalhoSchema = new mongoose.Schema({
  idGrupo: { type: String, required: true, trim: true, lowercase: true },
  empresaId: { type: mongoose.Schema.Types.ObjectId, ref: 'TicoEmpresa', required: true },
  contratoId: { type: mongoose.Schema.Types.ObjectId, ref: 'TicoContratoTrabalho', required: true },
  empresaNome: { type: String, required: true, trim: true, maxlength: 40 },
  funcionarioJid: { type: String, required: true, trim: true, lowercase: true },
  funcionarioAliases: { type: [String], default: [] },
  tipo: {
    type: String,
    enum: ['alimentacao'],
    required: true,
  },
  nome: { type: String, required: true, trim: true, maxlength: 40 },
  valor: { type: Number, required: true, min: 1, max: 10000000 },
  intervaloTurnos: { type: Number, default: 30, min: 1 },
  proximoPagamentoTurno: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['ativo', 'suspenso', 'encerrado'], default: 'ativo', index: true },
  pagamentosRealizados: { type: Number, default: 0, min: 0 },
  totalPago: { type: Number, default: 0, min: 0 },
  ultimoPagamentoTurno: { type: Number, default: 0, min: 0 },
  criadoPorJid: { type: String, required: true, trim: true, lowercase: true },
}, { timestamps: true, collection: 'ticobeneficiostrabalho' });

beneficioTrabalhoSchema.index(
  { idGrupo: 1, contratoId: 1, tipo: 1 },
  { unique: true, partialFilterExpression: { status: 'ativo' } },
);
beneficioTrabalhoSchema.index({ idGrupo: 1, empresaId: 1, status: 1 });
beneficioTrabalhoSchema.index({ idGrupo: 1, funcionarioJid: 1, status: 1 });

module.exports = mongoose.models.TicoBeneficioTrabalho ||
  mongoose.model('TicoBeneficioTrabalho', beneficioTrabalhoSchema);
