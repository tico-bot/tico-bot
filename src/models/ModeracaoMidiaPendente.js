'use strict';

const mongoose = require('mongoose');

const moderacaoMidiaPendenteSchema = new mongoose.Schema(
  {
    idGrupo: {
      type: String,
      required: true,
      trim: true,
      match: /@g\.us$/,
    },
    token: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: /^[a-f0-9]{12}$/,
    },
    messageId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    participanteJid: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    tipo: {
      type: String,
      enum: ['imagem', 'figurinha', 'video'],
      required: true,
    },
    hashMidia: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: /^[a-f0-9]{64}$/,
    },
    categorias: {
      type: [String],
      enum: ['pornografia', 'gore'],
      default: [],
    },
    pontuacaoSexual: { type: Number, min: 0, max: 1, default: 0 },
    pontuacaoGore: { type: Number, min: 0, max: 1, default: 0 },
    modo: {
      type: String,
      enum: ['revisao', 'remover'],
      default: 'revisao',
    },
    status: {
      type: String,
      enum: ['pendente', 'removida', 'ignorada', 'permitida'],
      default: 'pendente',
    },
    expiraEm: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    collection: 'moderacaomidiapendentes',
  },
);

moderacaoMidiaPendenteSchema.index(
  { idGrupo: 1, messageId: 1 },
  { unique: true, name: 'uniq_moderacao_midia_grupo_mensagem' },
);
moderacaoMidiaPendenteSchema.index(
  { idGrupo: 1, token: 1 },
  { unique: true, name: 'uniq_moderacao_midia_grupo_token' },
);
moderacaoMidiaPendenteSchema.index(
  { expiraEm: 1 },
  { expireAfterSeconds: 0, name: 'ttl_moderacao_midia_pendente' },
);

module.exports =
  mongoose.models.ModeracaoMidiaPendente ||
  mongoose.model('ModeracaoMidiaPendente', moderacaoMidiaPendenteSchema);
