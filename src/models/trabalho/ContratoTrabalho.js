'use strict';

const mongoose = require('mongoose');

const contratoTrabalhoSchema = new mongoose.Schema({
  idGrupo: { type: String, required: true, trim: true, lowercase: true },
  empresaId: { type: mongoose.Schema.Types.ObjectId, ref: 'TicoEmpresa', required: true },
  empresaNome: { type: String, required: true, trim: true },
  empresaOrigem: { type: String, enum: ['usuario', 'sistema'], default: 'usuario' },
  propostaId: { type: mongoose.Schema.Types.ObjectId, ref: 'TicoPropostaEmprego', required: true, unique: true },
  empregadorJid: { type: String, required: true, trim: true, lowercase: true },
  empregadorAliases: { type: [String], default: [] },
  funcionarioJid: { type: String, required: true, trim: true, lowercase: true },
  funcionarioAliases: { type: [String], default: [] },
  cargo: { type: String, required: true, trim: true, maxlength: 60 },
  salarioPorTurno: { type: Number, required: true, min: 1, max: 10000000 },
  status: {
    type: String,
    enum: ['ativo', 'encerrado', 'demitido', 'pedido_demissao'],
    default: 'ativo',
    index: true,
  },
  admitidoEm: { type: Date, default: Date.now },
  encerradoEm: { type: Date, default: null },
  motivoEncerramento: { type: String, default: null, trim: true, maxlength: 240 },
  ultimoTrabalho: { type: Date, default: null },
  reservaSalarioAtiva: { type: Boolean, default: false },
  turnosConcluidos: { type: Number, default: 0, min: 0 },
  totalAtrasoMs: { type: Number, default: 0, min: 0 },
  totalDescontos: { type: Number, default: 0, min: 0 },
  feriasDiasDisponiveis: { type: Number, default: 0, min: 0 },
  decimoTerceiroBaseAcumulada: { type: Number, default: 0, min: 0 },
  // O teto histórico aceita saldos antigos; os novos ciclos são limitados a 90 turnos pela configuração CLT.
  decimoTerceiroTurnosAcumulados: { type: Number, default: 0, min: 0, max: 360 },
  decimoTerceiroCiclosPagos: { type: Number, default: 0, min: 0 },
}, { timestamps: true, collection: 'ticocontratostrabalho' });

contratoTrabalhoSchema.index(
  { idGrupo: 1, funcionarioAliases: 1 },
  { unique: true, partialFilterExpression: { status: 'ativo' } },
);
contratoTrabalhoSchema.index({ idGrupo: 1, empresaId: 1, status: 1 });
contratoTrabalhoSchema.index({ idGrupo: 1, funcionarioJid: 1, createdAt: -1 });

module.exports = mongoose.models.TicoContratoTrabalho ||
  mongoose.model('TicoContratoTrabalho', contratoTrabalhoSchema);
