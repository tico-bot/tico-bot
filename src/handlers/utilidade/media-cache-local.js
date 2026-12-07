'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createMediaLibrary } = require('./media-library');

const DEFAULT_CACHE_ROOT = 'D:\\Media\\Tico\\Cache';
const DEFAULT_LIBRARY_ROOT = 'D:\\Media\\Tico\\Biblioteca Musical';
const DEFAULT_MAX_CACHE_BYTES = 30 * 1024 * 1024 * 1024;
const INDEX_VERSION = 2;

function normalizeQuery(query) {
  return String(query || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function hash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function sanitizeMeta(meta = {}) {
  const result = {};
  const strings = [
    'id', 'title', 'uploader', 'channel', 'artist', 'album', 'album_artist',
    'creator', 'track', 'genre', 'webpage_url', 'upload_date', 'thumbnail',
  ];
  const numbers = [
    'duration', 'view_count', 'like_count', 'comment_count',
    'width', 'height', 'fps',
  ];
  const arrays = ['artists', 'genres', 'categories', 'tags'];

  for (const field of strings) {
    if (typeof meta[field] === 'string' && meta[field].trim()) {
      result[field] = meta[field].trim().slice(0, 500);
    }
  }
  for (const field of numbers) {
    const value = Number(meta[field]);
    if (Number.isFinite(value) && value >= 0) result[field] = value;
  }
  for (const field of arrays) {
    if (!Array.isArray(meta[field])) continue;
    const limit = field === 'tags' ? 30 : 12;
    result[field] = [...new Set(meta[field]
      .filter(value => typeof value === 'string' && value.trim())
      .map(value => value.trim().slice(0, 160)))].slice(0, limit);
  }
  return result;
}

function createLocalMediaCache({
  root = DEFAULT_CACHE_ROOT,
  libraryRoot,
  enabled = process.platform === 'win32' && fs.existsSync('D:\\') &&
    !process.env.RENDER && !process.env.RENDER_SERVICE_ID,
  maxBytes = DEFAULT_MAX_CACHE_BYTES,
  now = Date.now,
  onLibraryError,
} = {}) {
  const resolvedLibraryRoot = libraryRoot || (
    path.resolve(root) === path.resolve(DEFAULT_CACHE_ROOT)
      ? DEFAULT_LIBRARY_ROOT
      : path.join(root, 'Biblioteca Musical')
  );
  const paths = {
    root,
    audio: path.join(root, 'Audio'),
    video: path.join(root, 'Video'),
    thumbnails: path.join(root, 'Thumbnails'),
    metadata: path.join(root, 'Metadata'),
    temp: path.join(root, 'Temp'),
    index: path.join(root, 'index.json'),
    library: resolvedLibraryRoot,
  };
  const mediaLibrary = createMediaLibrary({ root: resolvedLibraryRoot, enabled });
  const reportLibraryError = error => {
    if (typeof onLibraryError === 'function') onLibraryError(error);
    else console.warn('[media-cache] Falha ao actualizar a biblioteca musical:', error.message);
  };
  let writeQueue = Promise.resolve();
  const queryLocks = new Map();

  function ensureDirectories() {
    if (!enabled) return false;
    for (const directory of Object.values(paths)) {
      if (directory === paths.index) continue;
      fs.mkdirSync(directory, { recursive: true });
    }
    return true;
  }

  function isSafeKey(key) {
    return typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
  }

  function entryPath(key) {
    if (!isSafeKey(key)) return null;
    return path.join(paths.metadata, key + '.json');
  }

  function mediaPath(type, key) {
    if (!isSafeKey(key)) return null;
    const directory = type === 'audio' ? paths.audio
      : type === 'video' ? paths.video
      : type === 'thumbnail' ? paths.thumbnails
      : null;
    if (!directory) return null;
    const extension = type === 'audio' ? '.mp3'
      : type === 'video' ? '.mp4' : '.jpg';
    return path.join(directory, key + extension);
  }

  async function atomicWrite(filePath, data) {
    const temporaryPath = filePath + '.' + crypto.randomUUID() + '.tmp';
    try {
      await fs.promises.writeFile(temporaryPath, data);
      await fs.promises.rename(temporaryPath, filePath);
    } catch (error) {
      try { await fs.promises.unlink(temporaryPath); } catch {}
      throw error;
    }
  }

  async function readJson(filePath) {
    try {
      return JSON.parse(await fs.promises.readFile(filePath, 'utf8'));
    } catch {
      return null;
    }
  }

  async function readIndexUnlocked() {
    const existing = await readJson(paths.index);
    if (existing && existing.version === INDEX_VERSION && existing.aliases &&
        typeof existing.aliases === 'object' && existing.sourceIds &&
        typeof existing.sourceIds === 'object') {
      return existing;
    }

    const rebuilt = { version: INDEX_VERSION, aliases: {}, sourceIds: {} };
    let files = [];
    try { files = await fs.promises.readdir(paths.metadata); } catch {}
    for (const file of files.filter(name => name.endsWith('.json'))) {
      const record = await readJson(path.join(paths.metadata, file));
      if (!record || !isSafeKey(record.cacheKey) || !Array.isArray(record.aliases)) continue;
      for (const alias of record.aliases) {
        const normalized = normalizeQuery(alias);
        if (normalized) rebuilt.aliases[normalized] = record.cacheKey;
      }
      const sourceId = record.meta?.id || record.meta?.webpage_url;
      if (typeof sourceId === 'string' && sourceId.trim()) {
        rebuilt.sourceIds[sourceId.trim()] = record.cacheKey;
      }
    }
    await atomicWrite(paths.index, JSON.stringify(rebuilt, null, 2));
    return rebuilt;
  }

  function withWriteLock(task) {
    const result = writeQueue.then(task);
    writeQueue = result.catch(() => {});
    return result;
  }

  async function readRecord(key) {
    const filePath = entryPath(key);
    return filePath ? readJson(filePath) : null;
  }

  async function removeRecordUnlocked(key, index) {
    const record = await readRecord(key);
    try {
      await mediaLibrary.remove(key);
    } catch (error) {
      reportLibraryError(error);
    }
    for (const filePath of [
      mediaPath('audio', key),
      mediaPath('video', key),
      mediaPath('thumbnail', key),
      entryPath(key),
    ]) {
      if (filePath) {
        try { await fs.promises.unlink(filePath); } catch {}
      }
    }
    if (record?.aliases) {
      for (const alias of record.aliases) {
        const normalized = normalizeQuery(alias);
        if (index.aliases[normalized] === key) delete index.aliases[normalized];
      }
    }
    const sourceId = record?.meta?.id || record?.meta?.webpage_url;
    if (sourceId && index.sourceIds?.[sourceId] === key) delete index.sourceIds[sourceId];
  }

  async function pruneUnlocked() {
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) return;
    const index = await readIndexUnlocked();
    let files = [];
    try { files = await fs.promises.readdir(paths.metadata); } catch {}
    const records = [];
    let totalBytes = 0;

    for (const file of files.filter(name => name.endsWith('.json'))) {
      const filePath = path.join(paths.metadata, file);
      const record = await readJson(filePath);
      if (!record || !isSafeKey(record.cacheKey)) continue;
      let recordBytes = 0;
      for (const mediaFile of [
        mediaPath('audio', record.cacheKey),
        mediaPath('video', record.cacheKey),
        mediaPath('thumbnail', record.cacheKey),
      ]) {
        try { recordBytes += (await fs.promises.stat(mediaFile)).size; } catch {}
      }
      totalBytes += recordBytes;
      records.push({
        key: record.cacheKey,
        bytes: recordBytes,
        lastUsedAt: Number(record.lastUsedAt) || Number(record.createdAt) || 0,
      });
    }

    records.sort((a, b) => a.lastUsedAt - b.lastUsedAt);
    let changed = false;
    for (const record of records) {
      if (totalBytes <= maxBytes) break;
      await removeRecordUnlocked(record.key, index);
      totalBytes -= record.bytes;
      changed = true;
    }
    if (changed) await atomicWrite(paths.index, JSON.stringify(index, null, 2));
  }

  async function withLock(lockKey, task) {
    const previous = queryLocks.get(lockKey) || Promise.resolve();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const queued = previous.then(() => gate);
    queryLocks.set(lockKey, queued);
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (queryLocks.get(lockKey) === queued) queryLocks.delete(lockKey);
    }
  }

  async function withQueryLock(query, task) {
    const alias = normalizeQuery(query);
    if (!enabled || !alias) return task();
    return withLock('query:' + alias, task);
  }

  async function withSourceLock(sourceId, task) {
    const identity = String(sourceId || '').trim();
    if (!enabled || !identity) return task();
    return withLock('source:' + identity, task);
  }

  async function getAudioForKey(key, queryAlias = '', originalQuery = '') {
    if (!enabled || !isSafeKey(key)) return null;
    ensureDirectories();
    await writeQueue.catch(() => {});

    const record = await readRecord(key);
    if (!record) return null;
    const audioFile = mediaPath('audio', key);
    try {
      const stat = await fs.promises.stat(audioFile);
      if (!stat.isFile() || stat.size === 0) return null;
    } catch {
      return null;
    }

    const audioBuffer = await fs.promises.readFile(audioFile);
    const thumbnailFile = mediaPath('thumbnail', key);
    let thumbnailBuffer = null;
    try { thumbnailBuffer = await fs.promises.readFile(thumbnailFile); } catch {}

    record.lastUsedAt = now();
    const normalizedAlias = normalizeQuery(queryAlias);
    const aliasAdded = Boolean(normalizedAlias && !(record.aliases || []).includes(normalizedAlias));
    if (aliasAdded) {
      record.aliases = [...new Set([...(record.aliases || []), normalizedAlias])];
      record.query = String(originalQuery || record.query || '').trim();
    }
    await withWriteLock(async () => {
      await atomicWrite(entryPath(key), JSON.stringify(record, null, 2));
      if (normalizedAlias) {
        const index = await readIndexUnlocked();
        index.aliases[normalizedAlias] = key;
        await atomicWrite(paths.index, JSON.stringify(index, null, 2));
      }
      if (aliasAdded) {
        try {
          await mediaLibrary.upsert(record, audioFile);
        } catch (error) {
          reportLibraryError(error);
        }
      }
    });

    return {
      cacheKey: key,
      audioBuffer,
      thumbnailBuffer,
      meta: record.meta || {},
      nome: record.query || originalQuery,
      titulo: record.title || record.meta?.title || originalQuery,
    };
  }

  async function getAudio(query) {
    const alias = normalizeQuery(query);
    if (!enabled || !alias) return null;
    ensureDirectories();
    await writeQueue.catch(() => {});
    const index = await readIndexUnlocked();
    const key = index.aliases[alias];
    return getAudioForKey(key, alias, query);
  }

  async function getAudioBySourceId(sourceId, queryAlias = '') {
    const identity = String(sourceId || '').trim();
    if (!enabled || !identity) return null;
    ensureDirectories();
    await writeQueue.catch(() => {});
    const index = await readIndexUnlocked();
    const key = index.sourceIds[identity];
    return getAudioForKey(key, queryAlias, queryAlias);
  }

  async function saveAudio(query, {
    audioBuffer,
    meta = {},
    thumbnailBuffer = null,
  } = {}) {
    const alias = normalizeQuery(query);
    if (!enabled || !alias || !Buffer.isBuffer(audioBuffer) || audioBuffer.length === 0) return null;
    ensureDirectories();

    return withWriteLock(async () => {
      const cleanMeta = sanitizeMeta(meta);
      const sourceId = cleanMeta.id || cleanMeta.webpage_url || (cleanMeta.title + '|' + alias);
      const key = hash(sourceId || alias);
      const oldRecord = await readRecord(key);
      const aliases = [...new Set([...(oldRecord?.aliases || []), alias])];
      const audioFile = mediaPath('audio', key);
      const thumbnailFile = mediaPath('thumbnail', key);
      const createdAt = oldRecord?.createdAt || now();

      await atomicWrite(audioFile, audioBuffer);
      let thumbnailBytes = oldRecord?.thumbnailBytes || 0;
      if (Buffer.isBuffer(thumbnailBuffer) && thumbnailBuffer.length > 0) {
        await atomicWrite(thumbnailFile, thumbnailBuffer);
        thumbnailBytes = thumbnailBuffer.length;
      }

      const record = {
        cacheKey: key,
        query: String(query).trim(),
        title: cleanMeta.title || String(query).trim(),
        meta: cleanMeta,
        aliases,
        createdAt,
        lastUsedAt: now(),
        audioBytes: audioBuffer.length,
        videoBytes: oldRecord?.videoBytes || 0,
        thumbnailBytes,
      };
      await atomicWrite(entryPath(key), JSON.stringify(record, null, 2));

      const index = await readIndexUnlocked();
      index.aliases[alias] = key;
      const sourceIdentity = cleanMeta.id || cleanMeta.webpage_url;
      if (typeof sourceIdentity === 'string' && sourceIdentity.trim()) {
        index.sourceIds[sourceIdentity.trim()] = key;
      }
      await atomicWrite(paths.index, JSON.stringify(index, null, 2));
      try {
        await mediaLibrary.upsert(record, audioFile);
      } catch (error) {
        reportLibraryError(error);
      }
      await pruneUnlocked();
      return { cacheKey: key };
    });
  }

  async function getVideo(cacheKey) {
    if (!enabled || !isSafeKey(cacheKey)) return null;
    ensureDirectories();
    await writeQueue.catch(() => {});
    const record = await readRecord(cacheKey);
    if (!record) return null;
    const videoFile = mediaPath('video', cacheKey);
    try {
      const stat = await fs.promises.stat(videoFile);
      if (!stat.isFile() || stat.size === 0) return null;
    } catch {
      return null;
    }

    const buffer = await fs.promises.readFile(videoFile);
    record.lastUsedAt = now();
    await withWriteLock(() => atomicWrite(entryPath(cacheKey), JSON.stringify(record, null, 2)));
    return buffer;
  }

  async function saveVideo(cacheKey, videoBuffer) {
    if (!enabled || !isSafeKey(cacheKey) || !Buffer.isBuffer(videoBuffer) || videoBuffer.length === 0) {
      return false;
    }
    ensureDirectories();
    return withWriteLock(async () => {
      const record = await readRecord(cacheKey);
      if (!record) return false;
      await atomicWrite(mediaPath('video', cacheKey), videoBuffer);
      record.videoBytes = videoBuffer.length;
      record.lastUsedAt = now();
      await atomicWrite(entryPath(cacheKey), JSON.stringify(record, null, 2));
      await pruneUnlocked();
      return true;
    });
  }

  async function rebuildLibraryUnlocked() {
    if (!enabled) return { total: 0, artists: 0, genres: 0 };
    ensureDirectories();
    let files = [];
    try { files = await fs.promises.readdir(paths.metadata); } catch {}
    const records = [];
    for (const file of files.filter(name => name.endsWith('.json'))) {
      const record = await readJson(path.join(paths.metadata, file));
      if (!record || !isSafeKey(record.cacheKey)) continue;
      const audioPath = mediaPath('audio', record.cacheKey);
      try {
        const stat = await fs.promises.stat(audioPath);
        if (stat.isFile() && stat.size > 0) records.push({ record, audioPath });
      } catch {}
    }
    return mediaLibrary.rebuild(records);
  }

  function getTempPath(fileName) {
    if (!enabled) return null;
    ensureDirectories();
    const safeName = path.basename(String(fileName || 'temp.bin')).replace(/[^\w.%()\-]/g, '_');
    return path.join(paths.temp, safeName);
  }

  return {
    enabled,
    paths,
    maxBytes,
    normalizeQuery,
    withQueryLock,
    withSourceLock,
    getAudio,
    getAudioBySourceId,
    saveAudio,
    getVideo,
    saveVideo,
    getTempPath,
    rebuildLibrary: () => enabled
      ? withWriteLock(rebuildLibraryUnlocked)
      : Promise.resolve({ total: 0, artists: 0, genres: 0 }),
    getLibraryStats: () => enabled
      ? withWriteLock(() => mediaLibrary.stats())
      : Promise.resolve({ total: 0, artists: 0, genres: 0 }),
    prune: () => enabled ? withWriteLock(pruneUnlocked) : Promise.resolve(false),
  };
}

const localMediaCache = createLocalMediaCache();

module.exports = {
  DEFAULT_CACHE_ROOT,
  DEFAULT_LIBRARY_ROOT,
  DEFAULT_MAX_CACHE_BYTES,
  createLocalMediaCache,
  localMediaCache,
  normalizeQuery,
};
