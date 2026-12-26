'use strict';

const { isGroupStatusPost } = require('./message-filter-moderation');
const { isCountableMessageContent, isReactionMessageContent, unwrapMessageContent } = require('../../utils/message-content');

const GROUP_STATUS_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_VISIBILITY_GRACE_MS = 1_200;
const DEFAULT_RECENT_MESSAGE_MAX_AGE_MS = 5 * 60 * 1000;
const DEFAULT_VISIBILITY_MEMORY_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_STATUS_ENTRIES = 8_000;
const DEFAULT_MAX_VISIBILITY_ENTRIES = 20_000;

function getMessageIdentity(message) {
  const groupJid = String(message?.key?.remoteJid || '').trim();
  const messageId = String(message?.key?.id || '').trim();
  if (!groupJid.endsWith('@g.us') || !messageId) return null;
  return { groupJid, messageId, key: groupJid + '\u0000' + messageId };
}

function getTimestampSeconds(message) {
  const value = message?.messageTimestamp?.toNumber?.() ?? message?.messageTimestamp;
  const timestamp = Number(value);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;
}

function createGroupStatusWatch({
  now = Date.now,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  visibilityGraceMs = DEFAULT_VISIBILITY_GRACE_MS,
  recentMessageMaxAgeMs = DEFAULT_RECENT_MESSAGE_MAX_AGE_MS,
  visibilityMemoryTtlMs = DEFAULT_VISIBILITY_MEMORY_TTL_MS,
  statusTtlMs = GROUP_STATUS_TTL_MS,
  maxStatusEntries = DEFAULT_MAX_STATUS_ENTRIES,
  maxVisibilityEntries = DEFAULT_MAX_VISIBILITY_ENTRIES,
} = {}) {
  if (typeof now !== 'function' ||
      typeof setTimeoutFn !== 'function' ||
      typeof clearTimeoutFn !== 'function') {
    throw new TypeError('Dependências de tempo inválidas para o observador de Status.');
  }
  if (!Number.isFinite(visibilityGraceMs) || visibilityGraceMs < 0 ||
      !Number.isFinite(recentMessageMaxAgeMs) || recentMessageMaxAgeMs < 0 ||
      !Number.isFinite(visibilityMemoryTtlMs) || visibilityMemoryTtlMs <= 0 ||
      !Number.isFinite(statusTtlMs) || statusTtlMs <= 0 ||
      !Number.isInteger(maxStatusEntries) || maxStatusEntries < 1 ||
      !Number.isInteger(maxVisibilityEntries) || maxVisibilityEntries < 1) {
    throw new TypeError('Limites inválidos para o observador de Status.');
  }

  const recentStatuses = new Map();
  const primarySeen = new Map();
  const pendingVisibility = new Map();
  const sentinelOnly = new Map();

  function pruneMap(map, timestamp, maxEntries) {
    for (const [key, entry] of map) {
      if (entry.expiresAt <= timestamp) map.delete(key);
    }
    while (map.size > maxEntries) map.delete(map.keys().next().value);
  }

  function registerGroupStatus(message, timestamp) {
    if (!isGroupStatusPost(message)) return false;
    const identity = getMessageIdentity(message);
    const createdAtSeconds = getTimestampSeconds(message);
    if (!identity || !createdAtSeconds) return false;

    const expiresAt = createdAtSeconds * 1000 + statusTtlMs;
    if (expiresAt <= timestamp) return false;

    recentStatuses.delete(identity.key);
    recentStatuses.set(identity.key, {
      groupJid: identity.groupJid,
      messageId: identity.messageId,
      message,
      timestamp: createdAtSeconds * 1000,
      expiresAt,
    });
    pruneMap(recentStatuses, timestamp, maxStatusEntries);
    return true;
  }

  function recordPrimaryMessage(message) {
    const timestamp = now();
    registerGroupStatus(message, timestamp);

    const identity = getMessageIdentity(message);
    if (!identity) return false;

    primarySeen.delete(identity.key);
    primarySeen.set(identity.key, { expiresAt: timestamp + visibilityMemoryTtlMs });
    pruneMap(primarySeen, timestamp, maxVisibilityEntries);

    const pending = pendingVisibility.get(identity.key);
    if (pending) {
      clearTimeoutFn(pending.timer);
      pendingVisibility.delete(identity.key);
      pending.resolve({ sentinelaOnly: false, reason: 'recebida-pelo-socket-principal' });
    }
    return true;
  }

  function registerSentinelaMessage(message, { type } = {}) {
    const timestamp = now();
    registerGroupStatus(message, timestamp);

    const identity = getMessageIdentity(message);
    if (!identity || type !== 'notify' || message?.key?.fromMe === true ||
        !message?.message || isGroupStatusPost(message) ||
        !isCountableMessageContent(unwrapMessageContent(message.message)) ||
        isReactionMessageContent(message.message)) {
      return null;
    }

    const messageTimestamp = getTimestampSeconds(message);
    if (!messageTimestamp) return null;
    const ageMs = timestamp - messageTimestamp * 1000;
    if (ageMs < -60_000 || ageMs > recentMessageMaxAgeMs) return null;

    pruneMap(primarySeen, timestamp, maxVisibilityEntries);
    pruneMap(sentinelOnly, timestamp, maxVisibilityEntries);

    if (primarySeen.has(identity.key) || sentinelOnly.has(identity.key) ||
        pendingVisibility.has(identity.key)) {
      return null;
    }

    let resolveVisibility;
    const promise = new Promise(resolve => { resolveVisibility = resolve; });
    const pending = {
      resolve: resolveVisibility,
      timer: null,
    };
    pending.timer = setTimeoutFn(() => {
      if (pendingVisibility.get(identity.key) !== pending) return;
      pendingVisibility.delete(identity.key);
      sentinelOnly.set(identity.key, { expiresAt: now() + visibilityMemoryTtlMs });
      pruneMap(sentinelOnly, now(), maxVisibilityEntries);
      pending.resolve({ sentinelaOnly: true, reason: 'nao-recebida-pelo-socket-principal' });
    }, visibilityGraceMs);
    pending.timer?.unref?.();
    pendingVisibility.set(identity.key, pending);

    return { promise, shouldHandle: true };
  }

  function getRecentGroupStatuses(groupJid) {
    const timestamp = now();
    pruneMap(recentStatuses, timestamp, maxStatusEntries);
    const group = String(groupJid || '').trim();
    if (!group.endsWith('@g.us')) return [];

    return [...recentStatuses.values()]
      .filter(entry => entry.groupJid === group && entry.expiresAt > timestamp)
      .sort((a, b) => a.timestamp - b.timestamp)
      .map(entry => entry.message);
  }

  function dispose() {
    for (const pending of pendingVisibility.values()) {
      clearTimeoutFn(pending.timer);
      pending.resolve({ sentinelaOnly: false, reason: 'observador-encerrado' });
    }
    pendingVisibility.clear();
    primarySeen.clear();
    sentinelOnly.clear();
    recentStatuses.clear();
  }

  return Object.freeze({
    recordPrimaryMessage,
    registerSentinelaMessage,
    getRecentGroupStatuses,
    dispose,
  });
}

const groupStatusWatch = createGroupStatusWatch();

module.exports = {
  createGroupStatusWatch,
  groupStatusWatch,
  GROUP_STATUS_TTL_MS,
  DEFAULT_VISIBILITY_GRACE_MS,
  DEFAULT_RECENT_MESSAGE_MAX_AGE_MS,
};
