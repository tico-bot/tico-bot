'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { CATALOGO_ESPECIES, HABITATS } = require('../../../config/tico-creatures/catalogo');

const { MAX_TENTATIVAS, INSTRUMENTOS, HABITAT_ESPECIAL } = require("../../../utils/games/tico-creatures/regras-encontros");

const tentativaSchema = new mongoose.Schema({
  attemptId: { type: String, required: true, trim: true },
  requestId: { type: String, required: true, trim: true, maxlength: 128 },
  ownerKey: { type: String, required: true, trim: true, lowercase: true },
  instrument: { type: String, required: true, enum: Object.keys(INSTRUMENTOS), default: 'NONE' },
  chance: { type: Number, required: true, min: 5, max: 95, validate: Number.isInteger },
  roll: { type: Number, required: true, min: 1, max: 100, validate: Number.isInteger },
  result: { type: String, required: true, enum: ['SUCCESS', 'FAILED'] },
  creatureId: { type: String, default: null, trim: true },
  attemptedAt: { type: Date, required: true, default: Date.now },
}, { _id: false });

const encounterSchema = new mongoose.Schema({
  encounterId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    default: () => crypto.randomUUID(),
  },
  groupId: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    validate: {
      validator: value => typeof value === 'string' && value.endsWith('@g.us'),
      message: 'O encontro precisa pertencer a um grupo válido.',
    },
  },
  habitatId: {
    type: String,
    required: true,
    enum: HABITATS.map(h => h.habitatId),
  },
  source: { type: String, enum: ["MANUAL","AUTO","EVENT"], default: "MANUAL" },
  speciesId: {
    type: String,
    required: true,
    trim: true,
    validate: {
      validator: value => CATALOGO_ESPECIES.some(especie => especie.speciesId === value),
      message: 'A espécie do encontro não existe no catálogo.',
    },
  },
  status: {
    type: String,
    required: true,
    enum: ['ACTIVE', 'RESERVED', 'CAPTURED', 'ESCAPED', 'EXPIRED'],
    default: 'ACTIVE',
  },
  activeSlot: { type: Boolean, default: true, required: true },
  encounteredAt: { type: Date, default: Date.now, required: true },
  expiresAt: {
    type: Date,
    required: true,
    default: () => new Date(Date.now() + 60 * 60 * 1000),
  },
  attemptCount: {
    type: Number,
    default: 0,
    min: 0,
    max: MAX_TENTATIVAS,
    validate: Number.isInteger,
  },
  attemptedOwnerKeys: { type: [String], default: () => [] },
  attempts: { type: [tentativaSchema], default: () => [] },

  reservedBy: { type: String, default: null, trim: true, lowercase: true },
  reservationToken: { type: String, default: null, trim: true },
  reservationRequestId: { type: String, default: null, trim: true },
  reservationUntil: { type: Date, default: null },
  reservedChance: { type: Number, default: null, min: 5, max: 95 },
  reservedRoll: { type: Number, default: null, min: 1, max: 100 },

  capturedBy: { type: String, default: null, trim: true, lowercase: true },
  capturedCreatureId: { type: String, default: null, trim: true },
  capturedAt: { type: Date, default: null },
  escapedAt: { type: Date, default: null },
  expiredAt: { type: Date, default: null },
  schemaVersion: { type: Number, default: 1, min: 1 },
}, {
  timestamps: true,
  collection: 'tico_creature_encounters',
});

encounterSchema.index(
  { groupId: 1 },
  {
    unique: true,
    partialFilterExpression: { activeSlot: true },
    name: 'one_open_tico_creature_encounter_per_group',
  }
);
encounterSchema.index({ groupId: 1, status: 1, createdAt: -1 });
encounterSchema.index({ expiresAt: 1, status: 1 });
encounterSchema.index({ groupId: 1, 'attempts.requestId': 1 }, { unique: true, partialFilterExpression: { 'attempts.requestId': { $type: 'string' } }, name: 'unique_capture_request_in_group' });

encounterSchema.pre('validate', function () {
  if ((this.habitatId === HABITAT_ESPECIAL) !== (this.source === "EVENT")) this.invalidate("habitatId", "Ruínas do Eco são exclusivas de evento.");
  const especie = CATALOGO_ESPECIES.find(item => item.speciesId === this.speciesId);
  if (especie && !especie.habitatIds.includes(this.habitatId)) {
    this.invalidate('habitatId', 'A espécie não pertence ao habitat indicado.');
  }

  if (['ACTIVE', 'RESERVED'].includes(this.status) && this.activeSlot !== true) {
    this.invalidate('activeSlot', 'Um encontro aberto precisa ocupar a vaga do grupo.');
  }
  if (['CAPTURED', 'ESCAPED', 'EXPIRED'].includes(this.status) && this.activeSlot !== false) {
    this.invalidate('activeSlot', 'Um encontro encerrado precisa libertar a vaga do grupo.');
  }

  if (this.status === 'RESERVED' &&
      (!this.reservedBy || !this.reservationToken || !this.reservationRequestId || !this.reservationUntil)) {
    this.invalidate('reservationToken', 'Uma reserva precisa de proprietário, token, pedido e prazo.');
  }

  if (this.status === 'CAPTURED' && (!this.capturedBy || !this.capturedCreatureId || !this.capturedAt)) {
    this.invalidate('capturedCreatureId', 'Uma captura confirmada precisa de vencedor e indivíduo associado.');
  }

  if ((this.attempts || []).length > MAX_TENTATIVAS || this.attemptCount !== (this.attempts || []).length) {
    this.invalidate('attemptCount', 'O contador deve corresponder ao histórico e não pode exceder três tentativas.');
  }

  const owners = (this.attempts || []).map(item => item.ownerKey);
  if (new Set(owners).size !== owners.length ||
      new Set(this.attemptedOwnerKeys || []).size !== (this.attemptedOwnerKeys || []).length) {
    this.invalidate('attemptedOwnerKeys', 'Cada jogador só pode tentar uma vez por encontro.');
  }
});

module.exports = mongoose.models.TicoCreatureEncounter ||
  mongoose.model('TicoCreatureEncounter', encounterSchema);
