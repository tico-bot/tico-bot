'use strict';
const mongoose = require('mongoose');

// O mesmo acervo atende aos pacotes de grupo legados e às criações pessoais.
// idGrupo permanece compatível: grupos reais ou escopo reservado personal:<JID>.
const schema = new mongoose.Schema({
  idGrupo: { type: String, required: true, trim: true },
  nome: { type: String, required: true, trim: true, lowercase: true, maxlength: 20 },
  categoria: { type: String, trim: true, lowercase: true, maxlength: 20, default: null },
  animada: Boolean,
  etiquetas: { type: [{ type: String, maxlength: 20 }], default: undefined, validate: value => !value || value.length <= 5 },
  colecao: { type: String, maxlength: 20 },
  webp: { type: Buffer, required: true },
  criadoPor: { type: String, default: null },
  autorPublico: { type: String, maxlength: 30, default: null },
  audio: { type: Buffer, default: null },
  audioMime: { type: String, default: null },
  duracao: { type: Number, default: 0, min: 0, max: 25.25 },
  hash: { type: String },
  slot: { type: Number, min: 0, max: 59 },
  usos: { type: Number, default: 0, min: 0 },
  visibilidade: { type: String, enum: ['private','pending','published','reported','rejected'], default: 'private' },
  revisaoEm: { type: Date, default: null },
  motivoRevisao: { type: String, maxlength: 160, default: null },
}, { timestamps: true, collection: 'sticker_packs' });

schema.index({ idGrupo: 1, nome: 1 }, { unique: true });
schema.index({ idGrupo: 1, hash: 1 }, { unique: true, partialFilterExpression: { hash: { $type: 'string' } } });
schema.index({ idGrupo: 1, slot: 1 }, { unique: true, partialFilterExpression: { slot: { $type: 'number' } } });
schema.index({ visibilidade: 1, updatedAt: -1 });
module.exports = mongoose.models.StickerPack || mongoose.model('StickerPack', schema);
