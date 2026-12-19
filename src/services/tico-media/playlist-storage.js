'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { TICO_PLAYLIST } = require('../../config/tico-playlist');
const { localMediaCache } = require('./local-cache');

const ASSET_ID_PATTERN = /^[a-f0-9]{64}$/;
const DEFAULT_MAX_AUDIO_BYTES = 64 * 1024 * 1024;

function createPlaylistAudioStorage({
  root = TICO_PLAYLIST.audioRoot,
  enabled = localMediaCache.enabled,
  maxAudioBytes = DEFAULT_MAX_AUDIO_BYTES,
} = {}) {
  const paths = Object.freeze({ root: path.resolve(root) });

  function resolveAssetId({ assetId, cacheKey, sourceId, audioBuffer } = {}) {
    const provided = String(assetId || cacheKey || '').trim().toLowerCase();
    if (ASSET_ID_PATTERN.test(provided)) return provided;

    const identity = String(sourceId || '').trim();
    if (identity) {
      return crypto.createHash('sha256').update(identity).digest('hex');
    }
    if (Buffer.isBuffer(audioBuffer) && audioBuffer.length) {
      return crypto.createHash('sha256').update(audioBuffer).digest('hex');
    }
    return null;
  }

  function getAssetPath(assetId) {
    const normalized = String(assetId || '').trim().toLowerCase();
    if (!ASSET_ID_PATTERN.test(normalized)) return null;
    return path.join(paths.root, normalized + '.mp3');
  }

  async function ensureDirectory() {
    if (!enabled) return false;
    await fs.promises.mkdir(paths.root, { recursive: true });
    return true;
  }

  async function getAudioPath(assetId) {
    if (!enabled) return null;
    const filePath = getAssetPath(assetId);
    if (!filePath) return null;
    try {
      const stat = await fs.promises.stat(filePath);
      return stat.isFile() && stat.size > 0 ? filePath : null;
    } catch {
      return null;
    }
  }

  async function saveAudio({
    assetId,
    cacheKey,
    sourceId,
    audioBuffer,
  } = {}) {
    if (!enabled) return null;
    if (!Buffer.isBuffer(audioBuffer) || audioBuffer.length === 0) {
      throw new TypeError('O áudio da playlist precisa ser um Buffer não vazio.');
    }
    if (audioBuffer.length > maxAudioBytes) {
      throw new RangeError('O áudio ultrapassa o limite permitido para a playlist.');
    }

    const resolvedAssetId = resolveAssetId({ assetId, cacheKey, sourceId, audioBuffer });
    if (!resolvedAssetId) {
      throw new TypeError('Não foi possível identificar o arquivo de áudio da playlist.');
    }

    await ensureDirectory();
    const filePath = getAssetPath(resolvedAssetId);
    try {
      const stat = await fs.promises.stat(filePath);
      if (stat.isFile() && stat.size > 0) {
        return {
          assetId: resolvedAssetId,
          filePath,
          bytes: stat.size,
          created: false,
        };
      }
    } catch {}

    const temporaryPath = filePath + '.' + crypto.randomUUID() + '.tmp';
    let created = false;
    try {
      await fs.promises.writeFile(temporaryPath, audioBuffer, { flag: 'wx' });
      try {
        await fs.promises.link(temporaryPath, filePath);
        created = true;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile() || stat.size === 0) {
        throw new Error('O arquivo permanente da playlist foi gravado de forma inválida.');
      }
      return {
        assetId: resolvedAssetId,
        filePath,
        bytes: stat.size,
        created,
      };
    } finally {
      try { await fs.promises.unlink(temporaryPath); } catch {}
    }
  }

  async function getAudio(assetId) {
    const filePath = await getAudioPath(assetId);
    if (!filePath) return null;
    const audioBuffer = await fs.promises.readFile(filePath);
    return audioBuffer.length ? audioBuffer : null;
  }

  async function hasAudio(assetId) {
    return Boolean(await getAudioPath(assetId));
  }

  async function removeAudio(assetId) {
    if (!enabled) return false;
    const filePath = getAssetPath(assetId);
    if (!filePath) return false;
    try {
      await fs.promises.unlink(filePath);
      return true;
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }

  return Object.freeze({
    enabled,
    paths,
    maxAudioBytes,
    resolveAssetId,
    getAssetPath,
    saveAudio,
    getAudio,
    getAudioPath,
    hasAudio,
    removeAudio,
  });
}

const playlistAudioStorage = createPlaylistAudioStorage();

module.exports = {
  ASSET_ID_PATTERN,
  DEFAULT_MAX_AUDIO_BYTES,
  createPlaylistAudioStorage,
  playlistAudioStorage,
};
