'use strict';
const mongoose = require('mongoose');

const grupoConfigSchema = new mongoose.Schema(
  {
    idGrupo: { type: String, required: true, unique: true, trim: true },
    nomeGrupo: { type: String, default: null, trim: true },
    nomeCustom: { type: String, default: null, trim: true },
    modoInterface: { type: String, enum: ['interativo'], default: 'interativo' },
    // VIP manual é uma sobreposição administrativa; automático respeita a assinatura normal.
    planoAcessoManual: { type: String, enum: ['automatico', 'vip'], default: 'automatico' },

    // ── Prefixo ──────────────────────────────────────────────────
    prefixo: {
      type:      String,
      default:   '!',
      required:  true,
      match:     /^[\p{N}\p{P}\p{S}]$/u,
      trim:      true,
    },

    // ── Moderação ────────────────────────────────────────────────
    antiLink:          { type: Boolean, default: false },
    antiLinkMode:      { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: 'adv_del' },
    // null herda o estado do Anti-Link principal para preservar a proteção de convites dos grupos antigos.
    antiLinkGp:        { type: Boolean, default: null },
    antiLinkGpMode:    { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: 'ban' },
    antiDeleteAtivo:   { type: Boolean, default: false },
    antiEditAtivo:     { type: Boolean, default: false },
    gatilhosAtivo:      { type: Boolean, default: false },
    // Filtros de conteúdo; todos começam desligados e guardam consequências próprias por grupo.
    antiPalavraAtivo: { type: Boolean, default: false },
    antiPalavraMode: { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: 'adv_del' },
    antiPalavrasProibidas: { type: [String], default: [] },
    antiVideoAtivo: { type: Boolean, default: false },
    antiVideoMode: { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: 'adv_del' },
    antiImgAtivo: { type: Boolean, default: false },
    antiImgMode: { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: 'adv_del' },
    antiAudioAtivo: { type: Boolean, default: false },
    antiAudioMode: { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: 'adv_del' },
    antiDocAtivo: { type: Boolean, default: false },
    antiDocMode: { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: 'adv_del' },
    antiContatoAtivo: { type: Boolean, default: false },
    antiContatoMode: { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: 'adv_del' },
    antiStickerAtivo: { type: Boolean, default: false },
    antiStickerMode: { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: 'adv_del' },
    antiLocAtivo: { type: Boolean, default: false },
    antiLocMode: { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: 'adv_del' },
    antiCatalogoAtivo: { type: Boolean, default: false },
    antiCatalogoMode: { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: 'adv_del' },
    antiStatusGrupoAtivo: { type: Boolean, default: false },
    antiStatusGrupoMode: { type: String, enum: ['del', 'adv', 'ban', 'adv_del'], default: 'adv_del' },
    linksPermitidos:   { type: [String], default: [] },
    admsPermissao:     { type: [String], default: [] },
    // Identificadores PN/LID validados dos moderadores próprios do Tico neste grupo.
    moderadores:       { type: [String], default: [] },
    autoSticker:       { type: Boolean, default: false },
    figurinhaBanidaAtiva: { type: Boolean, default: true },
    figurinhaBanidaConsequencia: { type: String, enum: ['advertencia', 'banimento'], default: 'advertencia' },
    // Personalização do aviso de banimento, isolada por grupo.
    banMensagem: { type: String, default: null, trim: true, maxlength: 5000 },
    banMidia: { type: String, default: null, select: false },
    banMidiaTipo: { type: String, enum: ['image', 'video'], default: null },
    banMidiaMime: { type: String, default: null },
    banMidiaGif: { type: Boolean, default: false },
    slowModeAtivo:     { type: Boolean, default: false },
    slowModeSegundos:  { type: Number,  default: 30,  min: 1, max: 3600 },
    antiFloodAtivo:    { type: Boolean, default: false },
    antiFloodLimite:   { type: Number,  default: 5,   min: 5, max: 50 },
    antiFloodJanelaMs: { type: Number,  default: 10000, min: 5000, max: 60000 },

    // ── Sistemas ─────────────────────────────────────────────────
    sistemaAniversario: { type: Boolean, default: false },
    sistemaPet:         { type: Boolean, default: false },
    // Opt-in independente dos pets antigos; flags de rollout continuam obrigatórias.
    ticoCriaturasAtivo: { type: Boolean, default: false },
    ticoCriaturasSpawnAuto: { type: Boolean, default: false },
    sistemaGold:        { type: Boolean, default: false },
    medievalAtivo:      { type: Boolean, default: false },
    republicaAtivo:     { type: Boolean, default: false },
    botAtivo:           { type: Boolean, default: true  },
    xpAtivo:            { type: Boolean, default: false },
    // Referência interna da temporada; não é campo editável da configuração geral.
    temporadaAtivaId: { type: String, default: null },
    temporadaCriaturasAtivaId: {type:String,default:null},
    muralDestaquesAtivo:{type:Boolean,default:false},
    muralDestaquesLimiar:{type:Number,default:3,min:2,max:20},
    muralDestaquesEpoch:{type:Number,default:0},
    muralSugestoesAtivo:{type:Boolean,default:false},
    muralSugestoesEpoch:{type:Number,default:0},
    rankingSemanal:     { type: Boolean, default: false },
    atividadeSemanalAtiva: { type: Boolean, default: false },
    atividadeMinimaSemanal: { type: Number, default: 100, min: 1, max: 10000 },

    // Abertura e fecho automáticos, configurados separadamente por grupo.
    autoFecharAtivo: { type: Boolean, default: false },
    horaFechar: { type: String, default: null, trim: true },
    horaAbrir: { type: String, default: null, trim: true },
    autoFecharUltimoFechoDia: { type: String, default: null },
    autoFecharUltimaAberturaDia: { type: String, default: null },

    // ── Boas-vindas por grupo ────────────────────────────────────
    boasVindasFotoAtivo:    { type: Boolean, default: false },
    boasVindasTextoAtivo:   { type: Boolean, default: false },
    boasVindasFotoMensagem: { type: String,  default: null, trim: true },
    boasVindasTextoMensagem:{ type: String,  default: null, trim: true },
    // Base64 de JPEG comprimido; só é carregado explicitamente ao processar uma entrada.
    boasVindasFotoFundo:    { type: String, default: null, select: false },
    boasVindasMidia:         { type: String, default: null, select: false },
    boasVindasMidiaTipo:     { type: String, enum: ['image', 'video'], default: null },
    boasVindasMidiaMime:     { type: String, default: null },
    boasVindasMidiaGif:      { type: Boolean, default: false },
    // Campos legados mantidos para compatibilidade com registros antigos.
    bemVindoAtivo:    { type: Boolean, default: false },
    bemVindoMensagem: { type: String,  default: null,  trim: true },
    boasVindas:       { type: Boolean, default: true  },

    // ── Regras do Grupo ──────────────────────────────────────────
    regras:           { type: String,  default: null,  trim: true },
  },
  {
    timestamps: true,
    collection: 'grupoconfigs',
  }
);

module.exports =
  mongoose.models.GrupoConfig ||
  mongoose.model('GrupoConfig', grupoConfigSchema);
