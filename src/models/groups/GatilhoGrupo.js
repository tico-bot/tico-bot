'use strict';

const mongoose = require('mongoose');

const gatilhoItemSchema = new mongoose.Schema({
  frase: { type: String, required: true, trim: true, maxlength: 80 },
  fraseNormalizada: { type: String, required: true, trim: true, maxlength: 80 },
  resposta: { type: String, required: true, trim: true, maxlength: 500 },
  criadoPor: { type: String, default: null, trim: true },
}, { _id: true });

const gatilhoGrupoSchema = new mongoose.Schema({
  idGrupo: { type: String, required: true, unique: true, trim: true, index: true },
  gatilhos: { type: [gatilhoItemSchema], default: [] },
}, {
  timestamps: true,
  optimisticConcurrency: true,
  collection: 'gatilhos_grupo',
});

module.exports =
  mongoose.models.GatilhoGrupo ||
  mongoose.model('GatilhoGrupo', gatilhoGrupoSchema);
