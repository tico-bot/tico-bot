'use strict';

const mongoose = require('mongoose');
const {ITENS,LIMITE_ESTOQUE}=require('../../../config/tico-creatures/economia');

const creatureCollectionSchema = new mongoose.Schema({
  ownerKey: { type: String, required: true, trim: true, lowercase: true },
  groupId: { type: String, required: true, trim: true, lowercase: true },

  companionCreatureId: {
    type: String,
    default: null,
    trim: true,
  },
  teamCreatureIds: {
    type: [String],
    default: () => [],
    validate: [
      {
        validator: values => values.length <= 3,
        message: 'A equipa pode conter no máximo três criaturas.',
      },
      {
        validator: values => new Set(values).size === values.length,
        message: 'A equipa não pode conter a mesma criatura mais de uma vez.',
      },
    ],
  },
  // Kit diário de exploração, separado do inventário legado e sem valor monetário.
  captureKit: {
    day: { type: String, default: null },
    iris: { type: Number, min: 0, default: 0, validate: Number.isSafeInteger },
    aurora: { type: Number, min: 0, default: 0, validate: Number.isSafeInteger },
    eclipse: { type: Number, min: 0, default: 0, validate: Number.isSafeInteger },
  },
  inventory: Object.fromEntries(Object.keys(ITENS).map(id=>[id,{type:Number,min:0,max:LIMITE_ESTOQUE,default:0,validate:Number.isSafeInteger}])),
  revision: {
    type: Number,
    default: 0,
    min: 0,
    validate: Number.isSafeInteger,
  },
}, {
  timestamps: true,
  collection: 'tico_creature_collections',
});

creatureCollectionSchema.index(
  { ownerKey: 1, groupId: 1 },
  { unique: true }
);

creatureCollectionSchema.pre('validate', function () {
  if (
    this.companionCreatureId &&
    !(this.teamCreatureIds || []).includes(this.companionCreatureId)
  ) {
    this.invalidate(
      'companionCreatureId',
      'O companheiro principal deve ocupar um lugar na equipa.'
    );
  }
});

module.exports = mongoose.models.TicoCreatureCollection ||
  mongoose.model('TicoCreatureCollection', creatureCollectionSchema);
