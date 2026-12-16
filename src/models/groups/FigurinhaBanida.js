'use strict';

const mongoose = require('mongoose');

const figurinhaBanidaSchema = new mongoose.Schema(
  {
    idGrupo: {
      type: String,
      required: true,
      trim: true,
      match: /@g\.us$/,
    },
    hash: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: /^[a-f0-9]{64}$/,
    },
    codigo: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: /^[a-f0-9]{8}$/,
    },
    banidoPor: {
      type: String,
      required: true,
      trim: true,
      maxlength: 128,
    },
    nomeAdministrador: {
      type: String,
      default: null,
      trim: true,
      maxlength: 60,
    },
  },
  {
    timestamps: true,
    collection: 'figurinhasbanidas',
  },
);

figurinhaBanidaSchema.index(
  { idGrupo: 1, hash: 1 },
  { unique: true, name: 'uniq_figurinha_banida_grupo_hash' },
);
figurinhaBanidaSchema.index(
  { idGrupo: 1, codigo: 1 },
  { unique: true, name: 'uniq_figurinha_banida_grupo_codigo' },
);

module.exports =
  mongoose.models.FigurinhaBanida ||
  mongoose.model('FigurinhaBanida', figurinhaBanidaSchema);
