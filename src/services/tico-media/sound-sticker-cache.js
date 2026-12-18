'use strict';

const fs = require('fs');
const path = require('path');
const { BufferJSON } = require('@whiskeysockets/baileys');

const MAX_ENTRIES = 1000;
const CACHE_FILE = process.env.TICO_SOUND_STICKER_CACHE_FILE ||
  path.resolve(__dirname, '../../../sound-sticker-memory.json');
const soundStickers = new Map();

function makeCacheKey(remoteJid, messageId) {
  if (typeof remoteJid !== 'string' || !remoteJid || typeof messageId !== 'string' || !messageId) {
    return null;
  }
  return JSON.stringify([remoteJid, messageId]);
}

function persistCache() {
  const temporaryFile = CACHE_FILE + '.' + process.pid + '.tmp';
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    const serialized = JSON.stringify([...soundStickers.entries()], BufferJSON.replacer);
    fs.writeFileSync(temporaryFile, serialized, 'utf8');
    fs.renameSync(temporaryFile, CACHE_FILE);
    return true;
  } catch (error) {
    try { fs.rmSync(temporaryFile, { force: true }); } catch { /* ignore */ }
    console.warn('[SoundSticker] Não foi possível salvar a memória de áudio:', error.message);
    return false;
  }
}

function loadCache() {
  try {
    const raw = fs.readFileSync(CACHE_FILE, 'utf8');
    const entries = JSON.parse(raw, BufferJSON.reviver);
    if (!Array.isArray(entries)) return;

    for (const [key, entry] of entries) {
      if (!key || !entry?.key?.remoteJid || !entry?.key?.id ||
          !entry?.audioMessage?.mediaKey || !entry?.audioMessage?.directPath) continue;
      soundStickers.set(key, entry);
    }

    while (soundStickers.size > MAX_ENTRIES) {
      soundStickers.delete(soundStickers.keys().next().value);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('[SoundSticker] Não foi possível carregar a memória de áudio:', error.message);
    }
  }
}

loadCache();

function cacheSoundStickerMessage(message) {
  const remoteJid = message?.key?.remoteJid;
  const messageId = message?.key?.id;
  const key = makeCacheKey(remoteJid, messageId);
  if (!key || !message?.message) return false;

  // normalizeMessageContent opens audioStickerMessage and leaves its inner audioMessage
  // attached to stickerMessage. Do not depend on the quotedMessage copy: WhatsApp
  // deliberately removes the audio from replies to sound stickers.
  const { unwrapMessageContent } = require('../../utils/messaging/message-content');
  const content = unwrapMessageContent(message.message);
  const audioMessage = content?.stickerMessage?.audioMessage;
  if (!audioMessage?.mediaKey || !audioMessage?.directPath) return false;

  soundStickers.delete(key);
  soundStickers.set(key, {
    key: { ...message.key },
    audioMessage,
    cachedAt: Date.now(),
  });

  while (soundStickers.size > MAX_ENTRIES) {
    soundStickers.delete(soundStickers.keys().next().value);
  }

  // Persist only the original message key and encrypted-media download reference,
  // never the audio bytes or conversation text. The reference must survive restarts.
  persistCache();
  return true;
}

function getCachedSoundSticker(remoteJid, messageId) {
  const key = makeCacheKey(remoteJid, messageId);
  if (!key) return null;

  let entry = soundStickers.get(key);
  if (!entry) {
    // stanzaId is the canonical lookup key in WhatsApp replies. JID aliases may
    // differ (PN/LID) between the original upsert and contextInfo.remoteJid.
    const matches = [...soundStickers.values()].filter(candidate => candidate.key.id === messageId);
    if (matches.length === 1) entry = matches[0];
  }
  if (!entry) return null;

  const actualKey = makeCacheKey(entry.key.remoteJid, entry.key.id) || key;
  soundStickers.delete(actualKey);
  soundStickers.set(actualKey, entry);
  return {
    key: { ...entry.key },
    audioMessage: entry.audioMessage,
  };
}

function clearSoundStickerCache({ removePersisted = false } = {}) {
  soundStickers.clear();
  if (removePersisted) {
    try { fs.rmSync(CACHE_FILE, { force: true }); } catch { /* ignore */ }
  }
}

module.exports = {
  MAX_ENTRIES,
  CACHE_FILE,
  cacheSoundStickerMessage,
  getCachedSoundSticker,
  clearSoundStickerCache,
  persistSoundStickerCache: persistCache,
};
