'use strict';

const mongoose = require('mongoose');

const pppPerfilSchema = new mongoose.Schema({
  // Campo legado opcional; novos perfis são universais e não pertencem a um grupo.
  grupoId: { type: String, trim: true, index: true },
  userJid: { type: String, required: true, trim: true },
  identificadores: { type: [String], default: [] },
  codigo: { type: String, required: true, unique: true, uppercase: true, trim: true },
  nome: { type: String, required: true, trim: true, maxlength: 32 },
  idade: { type: Number, required: true, min: 13, max: 100 },
  faixaEtaria: {
    type: String,
    enum: ['13-17', '18+'],
    required: true,
    index: true,
    validate: {
      validator(value) {
        if (!Number.isInteger(this.idade)) return false;
        return value === (this.idade < 18 ? '13-17' : '18+');
      },
      message: 'A faixa etária precisa corresponder à idade declarada.',
    },
  },
  bio: { type: String, default: '', trim: true, maxlength: 160 },
  sexo: { type: String, enum: ['masculino', 'feminino', 'intersexo', null], default: null },
  genero: { type: String, enum: ['homem', 'mulher', 'nao-binario', 'agenero', 'outro', null], default: null },
  generoOutro: { type: String, default: '', trim: true, maxlength: 40 },
  orientacaoSexual: { type: String, enum: ['heterossexual', 'homossexual', 'bissexual', 'pansexual', 'assexual', 'demissexual', 'queer', 'outro', null], default: null, validate: { validator(value) { return !value || this.faixaEtaria === '18+'; }, message: 'Orientação sexual só pode ser guardada em perfis 18+.' } },
  permitirContato: { type: Boolean, default: false, validate: { validator(value) { return !value || this.faixaEtaria === '18+'; }, message: 'Partilha de contacto só pode ser activada em perfis 18+.' } },
  preferenciaGenero: { type: String, enum: ['todos', 'homem', 'mulher', 'nao-binario', 'agenero', 'outro'], default: 'todos' },
  idadeBuscaMin: { type: Number, min: 13, max: 100, default: null },
  idadeBuscaMax: { type: Number, min: 13, max: 100, default: null },
  fotoTipo: { type: String, enum: ['whatsapp', 'custom', 'none'], default: 'whatsapp' },
  fotoCustom: { type: Buffer, default: undefined, select: false },
  bloqueados: { type: [String], default: [] },
  bloqueioAdminEm: { type: Date, default: null },
  bloqueioAdminPor: { type: String, default: null, trim: true },
  ativo: { type: Boolean, default: true, index: true },
}, { timestamps: true, collection: 'ppp_perfis' });

pppPerfilSchema.index({ grupoId: 1, userJid: 1 }, { unique: true });
pppPerfilSchema.index({ grupoId: 1, ativo: 1, faixaEtaria: 1 });

module.exports = mongoose.models.PPPPerfil ||
  mongoose.model('PPPPerfil', pppPerfilSchema);
