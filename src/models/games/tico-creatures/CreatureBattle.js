'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');

const combatStatsSchema = new mongoose.Schema({
  vigor: { type: Number, required: true, min: 1, max: 200, validate: Number.isInteger },
  attack: { type: Number, required: true, min: 1, max: 200, validate: Number.isInteger },
  defense: { type: Number, required: true, min: 1, max: 200, validate: Number.isInteger },
  agility: { type: Number, required: true, min: 1, max: 200, validate: Number.isInteger },
}, { _id: false });

const techniqueSchema = new mongoose.Schema({
  moveId: { type: String, required: true, trim: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  affinity: { type: String, required: true, trim: true, maxlength: 20 },
  category: { type: String, required: true, enum: ['OFFENSIVE', 'DEFENSE', 'CONTROL', 'SUPPORT'] },
  power: { type: Number, required: true, min: 0, max: 100, validate: Number.isInteger },
  priority: { type: Number, default: 0, min: -10, max: 10, validate: Number.isInteger },
  cooldownTurns: { type: Number, default: 0, min: 0, max: 5, validate: Number.isInteger },
  cooldownRemaining: { type: Number, default: 0, min: 0, max: 6, validate: Number.isInteger },
  effectType: { type: String, default: null, enum: [null, 'BURN', 'SLOW', 'EXPOSED', 'GUARD', 'HEAL'] },
  effectDuration: { type: Number, default: 0, min: 0, max: 3, validate: Number.isInteger },
  effectPower: { type: Number, default: 0, min: 0, max: 100 },
}, { _id: false });

const effectSchema = new mongoose.Schema({
  type: { type: String, required: true, enum: ['BURN', 'SLOW', 'EXPOSED'] },
  turnsRemaining: { type: Number, required: true, min: 1, max: 2, validate: Number.isInteger },
  appliedTurn: { type: Number, default: 0, min: 0, validate: Number.isInteger },
}, { _id: false });

const combatantSchema = new mongoose.Schema({
  creatureId: { type: String, required: true, trim: true },
  speciesId: { type: String, required: true, trim: true },
  nickname: { type: String, default: null, trim: true, maxlength: 20 },
  level: { type: Number, required: true, min: 1, max: 100, validate: Number.isInteger },
  affinity: { type: String, required: true, trim: true, maxlength: 20 },
  stats: { type: combatStatsSchema, required: true },
  maxVigor: { type: Number, required: true, min: 1, max: 200, validate: Number.isInteger },
  vigor: { type: Number, required: true, min: 0, max: 200, validate: Number.isInteger },
  defeated: { type: Boolean, default: false },
  effects: { type: [effectSchema], default: () => [] },
  techniques: {
    type: [techniqueSchema],
    default: () => [],
    validate: values => values.length >= 1 && values.length <= 4 &&
      new Set(values.map(item => item.moveId)).size === values.length,
  },
}, { _id: false });

const actionSchema = new mongoose.Schema({
  actionId: { type: String, required: true, trim: true, maxlength: 180 },
  turnNumber: { type: Number, required: true, min: 1, validate: Number.isInteger },
  participantKey: { type: String, required: true, trim: true, lowercase: true },
  type: { type: String, required: true, enum: ['MOVE', 'GUARD', 'SWITCH', 'SURRENDER', 'PASS'] },
  moveId: { type: String, default: null, trim: true },
  targetCreatureId: { type: String, default: null, trim: true },
  submittedAt: { type: Date, required: true },
}, { _id: false });

const turnHistorySchema = new mongoose.Schema({
  turnNumber: { type: Number, required: true, min: 1, validate: Number.isInteger },
  resolvedAt: { type: Date, required: true },
  challengerAction: { type: String, required: true, enum: ['MOVE', 'GUARD', 'SWITCH', 'SURRENDER', 'PASS'] },
  opponentAction: { type: String, required: true, enum: ['MOVE', 'GUARD', 'SWITCH', 'SURRENDER', 'PASS'] },
  events: {
    type: [String],
    default: () => [],
    validate: values => values.length <= 30 && values.every(value => value.length <= 300),
  },
}, { _id: false });

const battleSchema = new mongoose.Schema({
  battleId: {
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
    validate: value => typeof value === 'string' && value.endsWith('@g.us'),
  },
  challengerKey: { type: String, required: true, trim: true, lowercase: true },
  opponentKey: { type: String, required: true, trim: true, lowercase: true },
  mode: { type: String, enum: ['PVP','PVE','COOP'], default: 'PVP' },
  bossId: { type: String, default: null },
  actionReceipts: { type: [String], default: () => [], validate: a=>a.length<=401 },
  contributedKeys: { type: [String], default: () => [], validate: a=>a.length<=2 },
  requestId: { type: String, default: null, trim: true, maxlength: 128 },
  participantKeys: {
    type: [String],
    required: true,
    validate: values => values.length >= 1 && values.length <= 2 && new Set(values).size === values.length,
  },
  challengerTeam: { type: [combatantSchema], default: () => [] },
  opponentTeam: { type: [combatantSchema], default: () => [] },
  activeCreatureIds: {
    challenger: { type: String, default: null, trim: true },
    opponent: { type: String, default: null, trim: true },
  },
  status: {
    type: String,
    required: true,
    enum: ['INVITED', 'TEAM_SELECTION', 'WAITING_ACTIONS', 'RESOLVING', 'FINISHED', 'CANCELLED', 'EXPIRED'],
    default: 'INVITED',
  },
  activeSlot: { type: Boolean, default: true, required: true },
  turnNumber: { type: Number, default: 0, min: 0, validate: Number.isInteger },
  actions: { type: [actionSchema], default: () => [] },
  turnDeadline: { type: Date, default: null },
  invitationExpiresAt: { type: Date, required: true },
  missedTurns: {
    challenger: { type: Number, default: 0, min: 0, max: 2, validate: Number.isInteger },
    opponent: { type: Number, default: 0, min: 0, max: 2, validate: Number.isInteger },
  },
  randomSeed: { type: String, required: true, trim: true, maxlength: 128 },
  history: {
    type: [turnHistorySchema],
    default: () => [],
    validate: values => values.length <= 200,
  },
  rewardSettledKeys: { type: [String], default: [] },
  rewardSettlements: { type: [new mongoose.Schema({ ownerKey: String, status: { type: String, enum: ['APPLIED', 'DAILY_LIMIT'] } }, { _id: false })], default: [] },
  winnerKey: { type: String, default: null, trim: true, lowercase: true },
  outcome: { type: String, default: null, enum: [null, 'CHALLENGER_WIN', 'OPPONENT_WIN', 'DRAW'] },
  endReason: {
    type: String,
    default: null,
    enum: [null, 'TEAM_DEFEATED', 'SURRENDER', 'INACTIVITY', 'BOTH_INACTIVE', 'TURN_LIMIT', 'DECLINED', 'INVITE_EXPIRED', 'TECHNICAL_CANCEL'],
  },
  finishedAt: { type: Date, default: null },
  revision: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
  schemaVersion: { type: Number, default: 1, min: 1 },
}, {
  timestamps: true,
  collection: 'tico_creature_battles',
});

battleSchema.index(
  { groupId: 1, participantKeys: 1 },
  {
    unique: true,
    partialFilterExpression: { activeSlot: true },
    name: 'one_active_battle_per_participant_and_group',
  }
);
battleSchema.index({ groupId: 1, actionReceipts: 1 }, {unique:true, partialFilterExpression:{'actionReceipts.0':{$exists:true}}, name:'unique_battle_action_receipt'});
battleSchema.index({ groupId: 1, status: 1, turnDeadline: 1 });
battleSchema.index({groupId:1,status:1,finishedAt:1,battleId:1},{name:'league_battles_by_finish'});
battleSchema.index({contributedKeys:1,status:1,mode:1,outcome:1},{name:'creature_boss_achievement'});
battleSchema.index({ groupId: 1, challengerKey: 1, requestId: 1 }, { unique: true, partialFilterExpression: { requestId: { $type: 'string' } }, name: 'unique_battle_request_per_challenger' });
battleSchema.index({ groupId: 1, challengerKey: 1, createdAt: -1 });
battleSchema.index({ groupId: 1, opponentKey: 1, createdAt: -1 });

battleSchema.pre('validate', function () {
  if (this.challengerKey && this.opponentKey && this.challengerKey === this.opponentKey) {
    this.invalidate('opponentKey', 'O jogador não pode desafiar a própria identidade.');
  }
  const expected = this.mode === 'PVE' ? 1 : 2;
  if(this.participantKeys.length!==expected || !this.participantKeys.includes(this.challengerKey) || (expected===2&&!this.participantKeys.includes(this.opponentKey))) this.invalidate('participantKeys','Participantes incompatíveis com a modalidade.');
  const ids = [
    ...(this.challengerTeam || []).map(item => item.creatureId),
    ...(this.opponentTeam || []).map(item => item.creatureId),
  ];
  if (new Set(ids).size !== ids.length) {
    this.invalidate('challengerTeam', 'Uma criatura não pode ocupar dois lugares na mesma batalha.');
  }
  for (const [lado, equipa, activeId] of [
    ['challenger', this.challengerTeam || [], this.activeCreatureIds?.challenger],
    ['opponent', this.opponentTeam || [], this.activeCreatureIds?.opponent],
  ]) {
    if (equipa.length > 3) this.invalidate(lado + 'Team', 'Uma equipa de batalha aceita até três criaturas.');
    if (equipa.length && activeId && !equipa.some(item => item.creatureId === activeId && !item.defeated)) {
      this.invalidate('activeCreatureIds.' + lado, 'A criatura activa deve estar viva e pertencer à equipa.');
    }
  }
  if (this.status === 'INVITED' && (!this.challengerTeam?.length || this.opponentTeam?.length)) {
    this.invalidate('challengerTeam', 'Um convite deve guardar apenas a equipa do desafiante.');
  }
  if (['WAITING_ACTIONS', 'RESOLVING'].includes(this.status)) {
    if (!this.challengerTeam?.length || !this.opponentTeam?.length || (this.mode === 'PVP' && this.challengerTeam.length !== this.opponentTeam.length)) {
      this.invalidate('opponentTeam', 'As duas equipas devem ter o mesmo tamanho entre um e três.');
    }
    if (!this.turnNumber || !this.turnDeadline) {
      this.invalidate('turnDeadline', 'Uma batalha activa precisa de turno e prazo.');
    }
  }
  const actionOwners = (this.actions || []).map(action => action.participantKey);
  if (new Set(actionOwners).size !== actionOwners.length || actionOwners.length > 2) {
    this.invalidate('actions', 'Cada participante só pode submeter uma acção por turno.');
  }
  const estadosAbertos = ['INVITED', 'TEAM_SELECTION', 'WAITING_ACTIONS', 'RESOLVING'];
  if (estadosAbertos.includes(this.status) !== (this.activeSlot === true)) {
    this.invalidate('activeSlot', 'A vaga activa deve corresponder ao estado da batalha.');
  }
  if (this.status === 'FINISHED' && (!this.outcome || !this.endReason || !this.finishedAt)) {
    this.invalidate('outcome', 'Uma batalha terminada precisa de resultado, motivo e data.');
  }
  if (this.outcome === 'DRAW' && this.winnerKey) {
    this.invalidate('winnerKey', 'Um empate não pode ter vencedor.');
  }
});

module.exports = mongoose.models.TicoCreatureBattle ||
  mongoose.model('TicoCreatureBattle', battleSchema);
