'use strict';

const mongoose = require('mongoose');

const empresaSchema = new mongoose.Schema({
  idGrupo: { type: String, required: true, trim: true, lowercase: true },
  nome: { type: String, required: true, trim: true, minlength: 3, maxlength: 40 },
  nomeNormalizado: { type: String, required: true, trim: true, lowercase: true },
  descricao: { type: String, default: '', trim: true, maxlength: 240 },
  ownerJid: { type: String, required: true, trim: true, lowercase: true },
  ownerAliases: { type: [String], default: [] },
  origem: { type: String, enum: ['usuario', 'sistema'], default: 'usuario', index: true },
  codigoSistema: { type: String, default: null, trim: true, lowercase: true },
  saldo: { type: Number, default: 0, min: 0 },
  folhaReservada: { type: Number, default: 0, min: 0 },
  status: {
    type: String,
    enum: ['ativa', 'suspensa', 'encerrada'],
    default: 'ativa',
    index: true,
  },
}, { timestamps: true, collection: 'ticoempresas' });

empresaSchema.index({ idGrupo: 1, nomeNormalizado: 1 }, { unique: true });
empresaSchema.index(
  { idGrupo: 1, ownerAliases: 1 },
  { unique: true, partialFilterExpression: { status: 'ativa' } },
);
empresaSchema.index({ idGrupo: 1, status: 1, createdAt: -1 });
empresaSchema.index(
  { idGrupo: 1, codigoSistema: 1 },
  { unique: true, partialFilterExpression: { origem: 'sistema', codigoSistema: { $type: 'string' } } },
);

module.exports = mongoose.models.TicoEmpresa || mongoose.model('TicoEmpresa', empresaSchema);
