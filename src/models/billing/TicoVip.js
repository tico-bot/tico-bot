'use strict';

const mongoose = require('mongoose');

const vipBackupSchema = new mongoose.Schema({
  groupId: { type: String, required: true, trim: true, index: true },
  createdBy: { type: String, required: true, trim: true },
  source: { type: String, enum: ['manual', 'automatic', 'pre-restore'], default: 'manual' },
  snapshot: { type: mongoose.Schema.Types.Mixed, required: true },
}, { timestamps: true, collection: 'ticovipbackups' });

vipBackupSchema.index({ groupId: 1, createdAt: -1 });

const vipTicketSchema = new mongoose.Schema({
  ticketId: { type: String, required: true, unique: true, trim: true },
  ownerJid: { type: String, required: true, trim: true, index: true },
  ownerAliases: { type: [String], default: [] },
  ownerPhone: { type: String, default: null, trim: true },
  ownerName: { type: String, default: 'Cliente VIP', trim: true },
  groupIds: { type: [String], default: [] },
  message: { type: String, required: true, trim: true, maxlength: 2000 },
  status: { type: String, enum: ['open', 'resolved'], default: 'open', index: true },
  resolvedAt: { type: Date, default: null },
  resolvedBy: { type: String, default: null },
}, { timestamps: true, collection: 'ticoviptickets' });

vipTicketSchema.index({ ownerJid: 1, status: 1, createdAt: -1 });

module.exports = {
  Backup: mongoose.models.TicoVipBackup || mongoose.model('TicoVipBackup', vipBackupSchema),
  Ticket: mongoose.models.TicoVipTicket || mongoose.model('TicoVipTicket', vipTicketSchema),
};
