'use strict';

const mongoose = require('mongoose');
const { NUM_CANTEIROS } = require('../../config/fazenda');

const ESTADOS_CANTEIRO = Object.freeze(['vazio', 'plantado', 'colhendo']);

const canteiroSchema = new mongoose.Schema({
  numero: { type: Number, required: true, enum: Array.from({ length: NUM_CANTEIROS }, (_, i) => i + 1) },
  estado: { type: String, enum: ESTADOS_CANTEIRO, default: 'vazio', required: true },
  plantioId: { type: String, default: null, trim: true },
  culturaKey: { type: String, default: null, trim: true, lowercase: true },
  plantadaEm: { type: Date, default: null },
  maturacaoEm: { type: Date, default: null },
  custoSementes: { type: Number, default: 0, min: 0 },
  recompensaBruta: { type: Number, default: 0, min: 0 },
  xpRecompensa: { type: Number, default: 0, min: 0 },
  colheitaRequestId: { type: String, default: null, trim: true },
}, { _id: false });

function criarCanteirosVazios() {
  return Array.from({ length: NUM_CANTEIROS }, (_, indice) => ({
    numero: indice + 1,
    estado: 'vazio',
  }));
}

const fazendaGrupoSchema = new mongoose.Schema({
  idWhatsApp: { type: String, required: true, trim: true, lowercase: true },
  idGrupo: { type: String, required: true, trim: true, lowercase: true },
  // Guarda somente identificadores normalizados/confirmados pelo módulo identity.
  aliasesIdentidade: { type: [String], default: () => [] },
  // Estoque de sementes compradas; as chaves correspondem ao catálogo central.
  sementes: { type: Map, of: Number, default: () => ({}) },
  canteiros: {
    type: [canteiroSchema],
    default: criarCanteirosVazios,
    validate: {
      validator: canteiros => Array.isArray(canteiros) && canteiros.length === NUM_CANTEIROS &&
        canteiros.every((canteiro, indice) => canteiro.numero === indice + 1),
      message: 'A Fazenda deve possuir exactamente três canteiros ordenados.',
    },
  },
  versaoDados: { type: Number, default: 1, min: 1 },
}, { timestamps: true });

fazendaGrupoSchema.index({ idWhatsApp: 1, idGrupo: 1 }, { unique: true });
// Cada alias confirmado só pode pertencer a uma Fazenda dentro do mesmo grupo.
// O índice multikey impede criações PN/LID duplicadas após a confirmação do vínculo.
fazendaGrupoSchema.index({ idGrupo: 1, aliasesIdentidade: 1 }, { unique: true });

fazendaGrupoSchema.statics.criarCanteirosVazios = criarCanteirosVazios;
fazendaGrupoSchema.statics.ESTADOS_CANTEIRO = ESTADOS_CANTEIRO;

module.exports = mongoose.models.FazendaGrupo ||
  mongoose.model('FazendaGrupo', fazendaGrupoSchema);
