'use strict';

const mongoose = require('mongoose');

const propostaEmpregoSchema = new mongoose.Schema({
  idGrupo: { type: String, required: true, trim: true, lowercase: true },
  codigo: { type: String, required: true, trim: true, lowercase: true },
  mensagemIds: { type: [String], default: [] },
  empresaId: { type: mongoose.Schema.Types.ObjectId, ref: 'TicoEmpresa', required: true },
  empresaNome: { type: String, required: true, trim: true },
  empregadorJid: { type: String, required: true, trim: true, lowercase: true },
  empregadorAliases: { type: [String], default: [] },
  candidatoJid: { type: String, required: true, trim: true, lowercase: true },
  candidatoAliases: { type: [String], default: [] },
  cargo: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
  salarioPorTurno: { type: Number, required: true, min: 1, max: 10000000 },
  mensagem: { type: String, default: '', trim: true, maxlength: 240 },
  tipoProcesso: {
    type: String,
    enum: ['manual', 'automatico'],
    default: 'manual',
    index: true,
  },
  processarEm: { type: Date, default: null, index: true },
  chanceAprovacao: { type: Number, default: null, min: 0, max: 100 },
  status: {
    type: String,
    enum: ['pendente', 'em_analise', 'aceita', 'recusada', 'cancelada', 'expirada'],
    default: 'pendente',
    index: true,
  },
  expiraEm: { type: Date, required: true, index: true },
  respondidaEm: { type: Date, default: null },
  contratoId: { type: mongoose.Schema.Types.ObjectId, ref: 'TicoContratoTrabalho', default: null },
}, { timestamps: true, collection: 'ticopropostastrabalho' });

propostaEmpregoSchema.index({ idGrupo: 1, codigo: 1 }, { unique: true });
propostaEmpregoSchema.index({ idGrupo: 1, mensagemIds: 1 });
propostaEmpregoSchema.index({ idGrupo: 1, candidatoAliases: 1, status: 1, createdAt: -1 });
propostaEmpregoSchema.index({ idGrupo: 1, empresaId: 1, status: 1, createdAt: -1 });
propostaEmpregoSchema.index({ status: 1, tipoProcesso: 1, processarEm: 1 });

module.exports = mongoose.models.TicoPropostaEmprego ||
  mongoose.model('TicoPropostaEmprego', propostaEmpregoSchema);
