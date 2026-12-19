'use strict';

const mongoose = require('mongoose');
const { REGRAS_FAMILIA } = require('../../services/familia/config');

const FilhoSchema = new mongoose.Schema({
  // Casal
  jidA:    { type: String, required: true, index: true, trim: true, lowercase: true }, // pai/mãe A
  jidB:    { type: String, required: true, index: true, trim: true, lowercase: true }, // pai/mãe B
  idGrupo: { type: String, required: true, index: true, trim: true, lowercase: true },

  // Identidade
  nome:          { type: String, required: true, trim: true },
  sexo:          { type: String, enum: ['menino', 'menina', 'pessoa'], required: true },
  personalidade: { type: String, required: true, trim: true },

  // Idade
  nascidoEm: { type: Date, default: Date.now }, // escala de idade definida em REGRAS_FAMILIA

  // Atributos (0–100)
  felicidade: { type: Number, default: 100, min: 0, max: 100 },
  fome:       { type: Number, default: 100, min: 0, max: 100 },
  sono:       { type: Number, default: 100, min: 0, max: 100 },
  alegria:    { type: Number, default: 100, min: 0, max: 100 },

  // Origem e identificação de adopções (sem alterar a lógica dos filhos biológicos).
  adotado: { type: Boolean, default: false, index: true },
  adotadoEm: { type: Date, default: null },
  adocaoSolicitacaoId: { type: mongoose.Schema.Types.ObjectId, default: null },
  // Quando a adoção envolve uma pessoa real do grupo, guarda sua identidade própria.
  adotadoUsuarioId: { type: String, default: null, trim: true, lowercase: true, index: true },

  // Estado
  doente: { type: Boolean, default: false },
  // Base de tempo persistida para deterioração catch-up; null migra de forma segura.
  ultimaAtualizacaoAtributos: { type: Date, default: null },

  // Guarda compartilhada
  guardaAtual: { type: String, default: null, trim: true, lowercase: true }, // jid de quem está com o filho agora
  ultimaTroca: { type: Date,   default: Date.now },

  // Cuidados individuais: cada ação possui cooldown próprio por filho.
  ultimoCuidado: { type: Date, default: null }, // legado; não usado pelo novo sistema
  ultimoAlimento: { type: Date, default: null },
  ultimoSono: { type: Date, default: null },
  ultimoCarinho: { type: Date, default: null },
  ultimaBrincadeira: { type: Date, default: null },
  descansoAte: { type: Date, default: null },
}, { timestamps: true });

// Índice composto para buscas comuns por grupo + casal
FilhoSchema.index({ idGrupo: 1, jidA: 1, jidB: 1 });
FilhoSchema.index(
  { adocaoSolicitacaoId: 1 },
  { unique: true, partialFilterExpression: { adocaoSolicitacaoId: { $type: 'objectId' } } }
);
// Uma pessoa pode pertencer a apenas uma família adotiva por grupo.
FilhoSchema.index(
  { idGrupo: 1, adotadoUsuarioId: 1 },
  { unique: true, partialFilterExpression: { adotadoUsuarioId: { $type: 'string' } } }
);

// ── Idade calculada em anos Tico, conforme a escala central da família ──
FilhoSchema.virtual('idade').get(function () {
  const ts = this.nascidoEm instanceof Date
    ? this.nascidoEm.getTime()
    : (this.nascidoEm ? new Date(this.nascidoEm).getTime() : Date.now());
  const validTs = isNaN(ts) ? Date.now() : ts;
  const diasVividos = (Date.now() - validTs) / (1000 * 60 * 60 * 24);
  return Math.max(0, Math.floor(diasVividos / REGRAS_FAMILIA.DIAS_REAIS_POR_ANO));
});

FilhoSchema.set('toJSON',   { virtuals: true });
FilhoSchema.set('toObject', { virtuals: true });

// ── Statics e Methods ─────────────────────────────────────────────────────────
FilhoSchema.statics.buscarFilhoDoCasal = function (idGrupo, user1, user2) {
  if (!idGrupo || !user1 || !user2) return null;
  const g = String(idGrupo).trim().toLowerCase();
  const u1 = String(user1).trim().toLowerCase();
  const u2 = String(user2).trim().toLowerCase();

  return this.findOne({
    idGrupo: g,
    $or: [
      { jidA: u1, jidB: u2 },
      { jidA: u2, jidB: u1 },
    ],
  });
};

FilhoSchema.methods.ajustarAtributo = function (attr, valorDelta) {
  const attrs = ['felicidade', 'fome', 'sono', 'alegria'];
  if (!attrs.includes(attr)) return;
  const atual = typeof this[attr] === 'number' ? this[attr] : 100;
  this[attr] = Math.min(100, Math.max(0, atual + valorDelta));
};

module.exports = mongoose.models.Filho || mongoose.model('Filho', FilhoSchema);