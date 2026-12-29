'use strict';
const mongoose = require('mongoose');

// Referências leves, nunca cópias do conteúdo. Uma ação por conta e figurinha.
const schema = new mongoose.Schema({
  owner: { type: String, required: true },
  sticker: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'StickerPack' },
  kind: { type: String, required: true, enum: ['favorite','report'] },
  slot: { type: Number, min: 0, max: 119 },
  reason: { type: String, enum: ['rights','abuse','privacy','other'], default: undefined },
}, { timestamps: true, collection: 'sticker_gallery_actions' });
schema.index({ owner: 1, sticker: 1, kind: 1 }, { unique: true });
schema.index({ owner: 1, kind: 1, slot: 1 }, { unique: true, partialFilterExpression: { slot: { $type: 'number' } } });
schema.index({ sticker: 1, kind: 1 });
schema.index({ owner: 1, kind: 1, createdAt: -1 });
module.exports = mongoose.models.StickerGalleryAction || mongoose.model('StickerGalleryAction', schema);
