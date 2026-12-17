'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { obterEspeciePorId } = require('../../../config/tico-creatures/catalogo');
const {
  NIVEL_INICIAL,
  NIVEL_MAXIMO,
  pontosDesenvolvimentoConquistados,
  nivelPorXp,
} = require('../../../utils/games/tico-creatures/progressao');

const ATRIBUTOS = ['vigor', 'attack', 'defense', 'agility'];

const developmentStatsSchema = new mongoose.Schema({
  vigor: { type: Number, default: 0, min: 0, max: 8, validate: Number.isInteger },
  attack: { type: Number, default: 0, min: 0, max: 8, validate: Number.isInteger },
  defense: { type: Number, default: 0, min: 0, max: 8, validate: Number.isInteger },
  agility: { type: Number, default: 0, min: 0, max: 8, validate: Number.isInteger },
}, { _id: false });

const careStateSchema = new mongoose.Schema({
  health: { type: Number, default: 100, min: 0, max: 100 },
  energy: { type: Number, default: 100, min: 0, max: 100 },
  fullness: { type: Number, default: 100, min: 0, max: 100 },
  hygiene: { type: Number, default: 100, min: 0, max: 100 },
  happiness: { type: Number, default: 60, min: 0, max: 100 },
}, { _id: false });

const evolutionHistorySchema = new mongoose.Schema({
  fromFormId: { type: String, required: true, trim: true },
  toFormId: { type: String, required: true, trim: true },
  changedAt: { type: Date, default: Date.now },
  source: { type: String, default: 'PROGRESSION', enum: ['PROGRESSION', 'EVENT', 'ADMIN'] },
}, { _id: false });

const creatureSchema = new mongoose.Schema({
  creatureId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    default: () => crypto.randomUUID(),
  },
  speciesId: {
    type: String,
    required: true,
    trim: true,
    validate: {
      validator: speciesId => Boolean(obterEspeciePorId(speciesId)),
      message: 'A espécie informada não existe no catálogo Tico Creatures.',
    },
  },
  ownerKey: { type: String, required: true, trim: true, lowercase: true },
  groupId: { type: String, required: true, trim: true, lowercase: true },

  nickname: {
    type: String,
    default: null,
    trim: true,
    maxlength: 20,
    validate: {
      validator: value => value === null || (typeof value === 'string' && value.length >= 2),
      message: 'O apelido deve ter entre 2 e 20 caracteres.',
    },
  },

  acquisitionMethod: {
    type: String,
    required: true,
    default: 'CAPTURE',
    enum: ['CAPTURE', 'EVENT', 'ADMIN_GRANT', 'LEGACY_IMPORT'],
  },
  capturedAt: { type: Date, default: Date.now },
  encounterId: { type: String, default: null, trim: true },
  habitatId: { type: String, default: null, trim: true },

  level: { type: Number, default: NIVEL_INICIAL, min: NIVEL_INICIAL, max: NIVEL_MAXIMO },
  xp: {
    type: Number,
    default: 0,
    min: 0,
    validate: {
      validator: Number.isSafeInteger,
      message: 'XP deve ser um inteiro seguro.',
    },
  },
  xpRewardReceipts: {
    type: [String],
    default: () => [],
    validate: {
      validator: values => new Set(values).size === values.length,
      message: 'Recibos de XP não podem conter IDs duplicados.',
    },
  },
  progressionRevision: {
    type: Number,
    default: 0,
    min: 0,
    validate: Number.isSafeInteger,
  },
  allocatedStats: {
    type: developmentStatsSchema,
    default: () => ({}),
  },
  trainingFocus: {
    type: String,
    default: null,
    enum: [null, 'potencia', 'guarda', 'mobilidade', 'equilibrio'],
  },

  bond: { type: Number, default: 0, min: 0, max: 100 },
  temperamentId: {
    type: String,
    default: null,
    enum: [null, 'sereno', 'curioso', 'impetuoso', 'cauteloso', 'afetuoso'],
  },
  currentFormId: { type: String, default: null, trim: true },
  evolutionHistory: { type: [evolutionHistorySchema], default: () => [] },

  learnedTechniqueIds: {
    type: [String],
    default: () => [],
    validate: {
      validator: values => values.length <= 100 && new Set(values).size === values.length,
      message: 'Técnicas aprendidas não podem conter IDs duplicados.',
    },
  },
  equippedTechniqueIds: {
    type: [String],
    default: () => [],
    validate: {
      validator: values => values.length <= 4 && new Set(values).size === values.length,
      message: 'A criatura pode equipar até quatro técnicas sem duplicados.',
    },
  },

  careState: {
    type: careStateSchema,
    default: () => ({}),
  },
  schemaVersion: { type: Number, default: 1, min: 1 },
}, {
  timestamps: true,
  collection: 'tico_creatures',
});

creatureSchema.index({ ownerKey: 1, groupId: 1, createdAt: -1 });
creatureSchema.index({ ownerKey: 1, groupId: 1, speciesId: 1 });
creatureSchema.index({ ownerKey: 1, groupId: 1, level: -1 });

// Uma captura só pode originar um indivíduo, sem indexar documentos legados sem encounterId.
creatureSchema.index(
  { encounterId: 1 },
  { unique: true, partialFilterExpression: { encounterId: { $type: 'string' } }, name: 'one_creature_per_encounter' }
);

creatureSchema.pre('validate', function () {
  if (Number.isSafeInteger(this.xp) && this.xp >= 0) {
    this.level = nivelPorXp(this.xp);
  }

  const stats = this.allocatedStats || {};
  const totalDistribuido = ATRIBUTOS.reduce(
    (total, atributo) => total + (Number(stats[atributo]) || 0),
    0
  );
  const nivelValido = Number.isInteger(this.level) &&
    this.level >= NIVEL_INICIAL && this.level <= NIVEL_MAXIMO;
  const pontosConquistados = nivelValido
    ? pontosDesenvolvimentoConquistados(this.level)
    : 0;

  if (nivelValido && totalDistribuido > pontosConquistados) {
    this.invalidate(
      'allocatedStats',
      'A distribuição ultrapassa os pontos de desenvolvimento conquistados.'
    );
  }

  const aprendidas = new Set(this.learnedTechniqueIds || []);
  for (const techniqueId of this.equippedTechniqueIds || []) {
    if (!aprendidas.has(techniqueId)) {
      this.invalidate(
        'equippedTechniqueIds',
        'Todas as técnicas equipadas devem estar na lista de técnicas aprendidas.'
      );
      break;
    }
  }
});

module.exports = mongoose.models.TicoCreature ||
  mongoose.model('TicoCreature', creatureSchema);
