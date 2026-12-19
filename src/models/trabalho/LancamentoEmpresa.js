'use strict';

const mongoose = require('mongoose');

const lancamentoEmpresaSchema = new mongoose.Schema({
  idGrupo: { type: String, required: true, trim: true, lowercase: true },
  empresaId: { type: mongoose.Schema.Types.ObjectId, ref: 'TicoEmpresa', required: true },
  requestId: { type: String, required: true, trim: true },
  tipo: { type: String, enum: ['aporte', 'saque', 'salario', 'ferias', 'decimo_terceiro', 'beneficio'], required: true },
  origemPagamento: { type: String, enum: ['empresa', 'sistema'], default: 'empresa' },
  responsavelJid: { type: String, required: true, trim: true, lowercase: true },
  beneficiarioJid: { type: String, default: null, trim: true, lowercase: true },
  contratoId: { type: mongoose.Schema.Types.ObjectId, ref: 'TicoContratoTrabalho', default: null },
  empresaNome: { type: String, default: '', trim: true, maxlength: 40 },
  cargo: { type: String, default: '', trim: true, maxlength: 60 },
  turnoNumero: { type: Number, default: 0, min: 0 },
  diasFerias: { type: Number, default: 0, min: 0, max: 30 },
  beneficioTipo: { type: String, default: null, trim: true },
  beneficioNome: { type: String, default: null, trim: true, maxlength: 40 },
  cicloPagamento: { type: Number, default: 0, min: 0 },
  valor: { type: Number, required: true, min: 1 },
  salarioBruto: { type: Number, default: 0, min: 0 },
  descontoAtraso: { type: Number, default: 0, min: 0 },
  atrasoMs: { type: Number, default: 0, min: 0 },
  imposto: { type: Number, default: 0, min: 0 },
  contribuicaoBolsaTico: { type: Number, default: 0, min: 0 },
  salarioLiquido: { type: Number, default: 0, min: 0 },
  saldoAnterior: { type: Number, required: true, min: 0 },
  saldoPosterior: { type: Number, required: true, min: 0 },
  descricao: { type: String, default: '', trim: true, maxlength: 240 },
}, { timestamps: true, collection: 'ticoempresalancamentos' });

lancamentoEmpresaSchema.index({ requestId: 1 }, { unique: true });
lancamentoEmpresaSchema.index({ idGrupo: 1, empresaId: 1, createdAt: -1 });
lancamentoEmpresaSchema.index({ idGrupo: 1, beneficiarioJid: 1, tipo: 1, createdAt: -1 });

module.exports = mongoose.models.TicoLancamentoEmpresa ||
  mongoose.model('TicoLancamentoEmpresa', lancamentoEmpresaSchema);
