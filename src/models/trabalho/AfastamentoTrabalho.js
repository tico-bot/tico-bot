'use strict';

const mongoose = require('mongoose');

const afastamentoTrabalhoSchema = new mongoose.Schema({
  idGrupo: { type: String, required: true, trim: true, lowercase: true },
  contratoId: { type: mongoose.Schema.Types.ObjectId, ref: 'TicoContratoTrabalho', required: true },
  empresaId: { type: mongoose.Schema.Types.ObjectId, ref: 'TicoEmpresa', required: true },
  empresaNome: { type: String, required: true, trim: true, maxlength: 40 },
  funcionarioJid: { type: String, required: true, trim: true, lowercase: true },
  funcionarioAliases: { type: [String], default: [] },
  codigo: { type: String, required: true, trim: true, lowercase: true, maxlength: 12 },
  mensagemIds: { type: [String], default: [] },
  tipo: { type: String, enum: ['ferias'], default: 'ferias', required: true },
  dias: { type: Number, required: true, min: 1, max: 30 },
  status: {
    type: String,
    enum: ['solicitado', 'aprovado', 'recusado', 'concluido', 'expirado'],
    default: 'solicitado',
    index: true,
  },
  controleAberto: { type: Boolean, default: true },
  solicitadoEm: { type: Date, default: Date.now },
  decididoEm: { type: Date, default: null },
  decididoPorJid: { type: String, default: null, trim: true, lowercase: true },
  inicio: { type: Date, default: null },
  fim: { type: Date, default: null },
  valorBruto: { type: Number, default: 0, min: 0 },
  imposto: { type: Number, default: 0, min: 0 },
  valorLiquido: { type: Number, default: 0, min: 0 },
  concluidoEm: { type: Date, default: null },
}, { timestamps: true, collection: 'ticoafastamentostrabalho' });

afastamentoTrabalhoSchema.index({ idGrupo:  1, codigo: 1 }, { unique: true });
afastamentoTrabalhoSchema.index({ idGrupo: 1, mensagemIds: 1 });
afastamentoTrabalhoSchema.index(
  { idGrupo: 1, contratoId: 1 },
  { unique: true, partialFilterExpression: { controleAberto: true } },
);
afastamentoTrabalhoSchema.index({ idGrupo: 1, empresaId: 1, status: 1, solicitadoEm: -1 });
afastamentoTrabalhoSchema.index({ idGrupo: 1, funcionarioJid: 1, createdAt: -1 });

module.exports = mongoose.models.TicoAfastamentoTrabalho ||
  mongoose.model('TicoAfastamentoTrabalho', afastamentoTrabalhoSchema);
