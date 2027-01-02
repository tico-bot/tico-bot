'use strict';

const crypto = require('node:crypto');
const Model = require('../models/groups/GroupModeration');
const { createAsyncTtlCache } = require('./tico-cache');
const { participantFor } = require('./tico-group-panel-access');
const { normalizarJidUsuario, getParticipantJids, isGroupJid } = require('../utils/identity');

const PERMISSIONS = Object.freeze(['mute', 'desmute', 'mutados', 'ban', 'delete', 'filtros']);
const RECOVERY = new Set(['help', 'ajuda', 'menu', 'bot', 'moderador', 'moderadores', 'desmute', 'prefixo', 'meupainel', 'painel', 'blockcmd']);
function active(record, now = Date.now()) {
  return record.status === 'active' && (!record.expiresAt || new Date(record.expiresAt).getTime() > now);
}
function identities(values) {
  return [...new Set(values.map(normalizarJidUsuario).filter(Boolean))].sort();
}
function verifiedIds(metadata, participant) {
  const ids = identities(getParticipantJids(participant));
  if (!ids.length || !Array.isArray(metadata?.participants)) throw new TypeError('Identidade não confirmada.');
  const actual = participantFor(metadata, participant?.id || ids[0]);
  const current = identities(getParticipantJids(actual));
  if (!actual || ids.some(id => !current.includes(id)) || current.some(id => participantFor(metadata, id) !== actual)) {
    throw new TypeError('Identidade ambígua. Atualize os participantes.');
  }
  return current;
}

// O catálogo editorial é construído uma vez por processo, não a cada mensagem.
let commandsByName;
function canonicalCommand(value) {
  const name = String(value || '').trim().replace(/^[!.,/#]+/u, '').toLowerCase();
  if (!commandsByName) {
    commandsByName = new Map();
    for (const entry of require('./tico-commands/public-catalog').getPublicCommandCatalog().commands) {
      for (const alias of [entry.command, ...entry.aliases]) commandsByName.set(alias.toLowerCase(), entry.command);
    }
  }
  return commandsByName.get(name) || null;
}
function isProtectedCommand(command) {
  const canonical = canonicalCommand(command) || String(command || '').trim().replace(/^[!.,/#]+/u, '').toLowerCase();
  const policies = require('./tico-group-moderators').MODERATOR_COMMAND_POLICIES;
  return RECOVERY.has(canonical) || Object.hasOwn(policies || {}, canonical);
}
// Uma restrição com LID confirmado não pode afectar outro LID por PN reutilizado.
function matchesIdentity(stored, candidates) {
  const lids = stored.filter(id => id.endsWith('@lid'));
  const candidateLids = candidates.filter(id => id.endsWith('@lid'));
  if (lids.length && candidateLids.length && !lids.some(id => candidateLids.includes(id))) return false;
  return stored.some(id => candidates.includes(id));
}
function createGovernance({ model = Model, now = () => Date.now() } = {}) {
  // Cache de triagem: nunca autoriza uma remoção, concessão ou atualização.
  const cacheStore = new Map();
  const cache = createAsyncTtlCache({ ttlMs: 2000, now, cache: cacheStore,
    shouldCache: (_value, key) => cacheStore.has(key) || cacheStore.size < 512 });
  function blank(group) { return { group, revision: 0, restrictions: [], roles: [], blocks: [], emergency: null, history: [] }; }
  async function read(group) {
    if (!isGroupJid(group)) throw new TypeError('Grupo inválido.');
    return await model.findOne({ group }).lean() || blank(group);
  }
  function readCached(group) { return cache.getOrLoad(group, () => read(group)); }
  async function mayHave(group, ids, kind = 'mute') {
    const targets = identities(ids);
    return (await readCached(group)).restrictions.some(r => r.kind === kind && active(r, now()) && r.ids.some(id => targets.includes(id)));
  }
  async function change(group, actor, action, edit) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const state = await read(group);
      const revision = state.revision;
      const before = JSON.stringify(state);
      const historyLength = state.history.length;
      edit(state);
      if (JSON.stringify(state) === before) return state;
      if (state.history.length === historyLength) state.history.push({ id: crypto.randomUUID(), action, actor: normalizarJidUsuario(actor), at: new Date(now()), status: 'confirmed' });
      state.history = state.history.slice(-300);
      const { _id, __v, createdAt, updatedAt, ...data } = state;
      data.revision = revision + 1;
      try {
        const result = await model.updateOne({ group, revision }, { $set: data, $setOnInsert: { _id: group } }, { upsert: revision === 0 });
        if (result.modifiedCount || result.upsertedCount) { cache.invalidate(group); return { ...state, revision: data.revision }; }
      } catch (error) { if (error.code !== 11000) throw error; }
    }
    throw new Error('O grupo foi alterado por outra operação. Tente novamente.');
  }
  async function restrict(group, ids, options = {}) {
    const targetIds = identities(ids);
    if (!targetIds.length) throw new TypeError('Identidade inválida.');
    const kind = options.kind || 'mute';
    if (!['mute', 'return'].includes(kind)) throw new TypeError('Restrição inválida.');
    const expiresAt = options.expiresAt ? new Date(options.expiresAt) : null;
    if (expiresAt && (!Number.isFinite(+expiresAt) || +expiresAt <= now())) throw new TypeError('Expiração inválida.');
    return change(group, options.actor, kind, state => {
      const matches = state.restrictions.filter(r => r.kind === kind && matchesIdentity(r.ids, targetIds));
      if (matches.length > 1) throw new TypeError('Restrições ambíguas. Revogue os registros antes de continuar.');
      const previous = matches[0];
      const updatedIds = targetIds.some(id => id.endsWith('@lid')) ? targetIds : identities([...targetIds, ...(previous?.ids || []).filter(id => id.endsWith('@lid'))]);
      const record = { id: previous?.id || crypto.randomUUID(), kind, ids: updatedIds,
        reason: String(options.reason || '').slice(0, 300), actor: normalizarJidUsuario(options.actor),
        createdAt: new Date(now()), expiresAt, status: 'active' };
      state.restrictions = state.restrictions.filter(r => r.id !== record.id);
      if (state.restrictions.length >= 2000) throw new RangeError('Limite de restrições do grupo atingido.');
      state.restrictions.push(record);
      state.history.push({ id: crypto.randomUUID(), action: kind, actor: record.actor, at: record.createdAt,
        status: 'confirmed', restrictionId: record.id, targetIds: record.ids, reason: record.reason, expiresAt: record.expiresAt });
    });
  }
  async function revoke(group, ids, kind = 'mute', actor = null) {
    const targetIds = identities(ids);
    let changed = false;
    await change(group, actor, 'revoke-' + kind, state => {
      changed = false;
      for (const item of state.restrictions) {
        if (item.kind === kind && matchesIdentity(item.ids, targetIds) && item.status === 'active') {
          item.status = 'revoked'; item.revokedAt = new Date(now()); changed = true;
        }
      }
      if (changed) state.history.push({ id: crypto.randomUUID(), action: 'revoke-' + kind,
        actor: normalizarJidUsuario(actor), at: new Date(now()), status: 'confirmed', targetIds });
    });
    return changed;
  }
  async function revokeById(group, id, actor = null) {
    let found = false;
    await change(group, actor, 'revoke', state => {
      const item = state.restrictions.find(r => r.id === id);
      found = Boolean(item);
      if (!item || item.status !== 'active') return;
      item.status = 'revoked'; item.revokedAt = new Date(now());
      state.history.push({ id: crypto.randomUUID(), action: 'revoke-' + item.kind, actor: normalizarJidUsuario(actor),
        at: new Date(now()), status: 'confirmed', restrictionId: id, targetIds: item.ids });
    });
    return found;
  }
  async function has(group, ids, kind = 'mute') {
    const state = await read(group);
    const targets = identities(ids);
    return state.restrictions.some(r => r.kind === kind && active(r, now()) && matchesIdentity(r.ids, targets));
  }
  async function muted(group) {
    return new Set((await read(group)).restrictions.filter(r => r.kind === 'mute' && active(r, now())).map(r => r.ids[0]));
  }
  async function clear(group, actor = null) {
    return change(group, actor, 'clear-mutes', state => {
      state.restrictions.filter(r => r.kind === 'mute' && r.status === 'active').forEach(r => { r.status = 'revoked'; r.revokedAt = new Date(now()); });
    });
  }
  async function permits(group, ids, command, operation) {
    const operations = require('./tico-group-moderators').MODERATOR_COMMAND_POLICIES[command];
    if (!operations?.includes(operation) || operation === 'mass') return false;
    const state = await read(group);
    return state.roles.some(r => matchesIdentity(r.ids, identities(ids)) && r.permissions.includes(command));
  }
  function hasPolicy(state) {
    return state.blocks.length > 0 || Boolean(state.emergency && active(state.emergency, now()));
  }
  async function blocked(group, ids, command) {
    if (isProtectedCommand(command)) return false;
    const canonical = canonicalCommand(command);
    const state = await read(group);
    return Boolean(state.emergency && active(state.emergency, now())) ||
      Boolean(canonical && state.blocks.some(b => b.command === canonical && (!b.ids.length || matchesIdentity(b.ids, identities(ids)))));
  }
  async function hasCustomRole(group, ids) {
    return (await read(group)).roles.some(r => matchesIdentity(r.ids, identities(ids)));
  }
  async function configure(group, actor, body, targetIds = []) {
    if (!body || typeof body !== 'object') throw new TypeError('Configuração inválida.');
    const action = body.action;
    if (!['role', 'remove-role', 'block', 'unblock', 'unblock-command', 'emergency', 'end-emergency'].includes(action)) throw new TypeError('Ação inválida.');
    const ids = identities(targetIds);
    return change(group, actor, action, state => {
      if (action === 'role') {
        const name = String(body.name || '').trim();
        if (!ids.length || !name || name.length > 60 || !Array.isArray(body.permissions) ||
            !body.permissions.length || body.permissions.some(p => !PERMISSIONS.includes(p))) throw new TypeError('Cargo ou permissões inválidos.');
        state.roles = state.roles.filter(r => !matchesIdentity(r.ids, ids));
        if (state.roles.length >= 100) throw new RangeError('Limite de cargos atingido.');
        state.roles.push({ id: crypto.randomUUID(), name, ids, permissions: [...new Set(body.permissions)] });
      } else if (action === 'remove-role') {
        state.roles = state.roles.filter(r => r.id !== body.id);
      } else if (action === 'block') {
        const command = canonicalCommand(body.command);
        if (!command || isProtectedCommand(command)) throw new TypeError('Comando desconhecido ou protegido para recuperação.');
        if (state.blocks.length >= 200) throw new RangeError('Limite de bloqueios atingido.');
        if (!state.blocks.some(b => b.command === command && JSON.stringify(b.ids) === JSON.stringify(ids))) {
          state.blocks.push({ id: crypto.randomUUID(), command, ids });
        }
      } else if (action === 'unblock-command') {
        const command = canonicalCommand(body.command);
        if (!command || isProtectedCommand(command)) throw new TypeError('Comando desconhecido ou protegido.');
        state.blocks = state.blocks.filter(b => b.command !== command || b.ids.length !== 0);
      } else if (action === 'unblock') {
        state.blocks = state.blocks.filter(b => b.id !== body.id);
      } else if (action === 'emergency') {
        const minutes = Number(body.minutes);
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) throw new TypeError('Informe de 1 a 1440 minutos.');
        state.emergency = { status: 'active', actor, createdAt: new Date(now()), expiresAt: new Date(now() + minutes * 60000) };
      } else if (state.emergency) state.emergency.status = 'revoked';
    });
  }
  async function recordOutcome(group, action, confirmed, targetIds = [], options = {}) {
    return change(group, null, action, state => {
      state.history.push({ id: crypto.randomUUID(), action, at: new Date(now()), status: confirmed ? 'confirmed' : 'failed',
        targetIds: identities(targetIds).slice(0, 10), actor: normalizarJidUsuario(options.actor), reason: String(options.reason || '').slice(0, 300) });
    });
  }
  return { read, readCached, mayHave, hasPolicy, change, restrict, revoke, revokeById, has, muted, clear, permits, blocked, hasCustomRole, configure, recordOutcome };
}
module.exports = { createGovernance, active, identities, verifiedIds, canonicalCommand, isProtectedCommand, matchesIdentity, PERMISSIONS, RECOVERY, ...createGovernance() };
