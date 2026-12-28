'use strict';

const crypto = require('node:crypto');
const { getSenderJid, getAlternateSenderJids, normalizarJid } = require('../../../utils/identity');

const PENDING_MUSIC_TTL_MS = 10 * 60 * 1000;

function getPendingMusicKeys(msg) {
  const senderJid = getSenderJid(msg);
  const candidates = [senderJid, senderJid ? normalizarJid(senderJid) : null, ...getAlternateSenderJids(msg)];
  return [...new Set(candidates.filter(value => typeof value === 'string' && value.trim()))];
}

function findPendingMusicForMessage(pendingMusic, msg) {
  if (!(pendingMusic instanceof Map)) return null;
  for (const key of getPendingMusicKeys(msg)) {
    const pending = pendingMusic.get(key);
    if (pending) return pending;
  }
  return null;
}

function findPendingMusicByToken(pendingMusic, token) {
  if (!token || !(pendingMusic instanceof Map)) return null;
  for (const pending of pendingMusic.values()) {
    if (pending?.interactiveToken === token) return pending;
  }
  return null;
}

function storePendingMusicForMessage(pendingMusic, msg, pending, ttlMs = PENDING_MUSIC_TTL_MS) {
  if (!(pendingMusic instanceof Map)) throw new TypeError('pendingMusic precisa ser um Map.');
  const keys = getPendingMusicKeys(msg);
  if (keys.length === 0) throw new Error('Não foi possível identificar o remetente da música.');
  pending.interactiveToken ||= crypto.randomBytes(8).toString('hex');
  pending.interactiveOwnerKeys = new Set(keys);
  pending.interactiveWarnings ||= new Set();
  for (const key of keys) pendingMusic.set(key, pending);
  const timer = setTimeout(() => {
    for (const key of keys) {
      if (pendingMusic.get(key) === pending) pendingMusic.delete(key);
    }
  }, ttlMs);
  timer.unref?.();
  return keys;
}

module.exports = { findPendingMusicByToken, getPendingMusicKeys, findPendingMusicForMessage, storePendingMusicForMessage };
