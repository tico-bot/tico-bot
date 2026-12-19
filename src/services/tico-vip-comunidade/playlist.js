'use strict';

const mongoose = require('mongoose');
const TicoPlaylist = require('../../models/media/TicoPlaylist');
const { TICO_PLAYLIST } = require('../../config/tico-playlist');
const { normalizarJidUsuario } = require('../../utils/identity/jid');
const { resolveCanonicalUserId } = require('../../utils/identity');
const { assinaturaComunidadeAtiva } = require('./politica');
const { validDedicatedNumber } = require('./beneficios-vip');
const { playlistAudioStorage } = require('../tico-media/playlist-storage');

const COMMUNITY_SUBSCRIPTIONS_COLLECTION = 'ticocommunitysubscriptions';

function clonePlaylist(playlist) {
  if (!playlist) return null;
  return typeof playlist.toObject === 'function' ? playlist.toObject() : playlist;
}

function getDefaultSubscriptionLookup(connection = mongoose.connection) {
  return async instanceId => {
    if (!connection || connection.readyState !== 1 ||
        typeof connection.collection !== 'function') return null;
    return connection
      .collection(COMMUNITY_SUBSCRIPTIONS_COLLECTION)
      .findOne({ instanceId });
  };
}

function normalizeTrackMetadata(pending, assetId, savedAt) {
  const meta = pending?.meta || {};
  const artists = Array.isArray(meta.artists)
    ? meta.artists.filter(value => typeof value === 'string' && value.trim())
    : [];
  const artist = meta.artist || artists.join(', ') ||
    meta.uploader || meta.channel || null;
  const duration = Number(meta.duration);

  return {
    assetId,
    sourceId: typeof meta.id === 'string' ? meta.id : null,
    title: String(pending?.titulo || meta.title || pending?.nome || 'Faixa sem título')
      .trim().slice(0, 240),
    artist: artist ? String(artist).trim().slice(0, 200) : null,
    album: meta.album ? String(meta.album).trim().slice(0, 200) : null,
    duration: Number.isFinite(duration) && duration >= 0 ? duration : null,
    sourceUrl: typeof meta.webpage_url === 'string'
      ? meta.webpage_url.slice(0, 1200)
      : null,
    savedAt,
  };
}

function isDuplicateKeyError(error) {
  return error?.code === 11000 || error?.code === 11001;
}

function createTicoPlaylistService({
  Model = TicoPlaylist,
  audioStorage = playlistAudioStorage,
  role = process.env.TICO_INSTANCE_ROLE || 'primary',
  instanceId = process.env.TICO_INSTANCE_ID || 'primary',
  getSubscription = getDefaultSubscriptionLookup(),
  resolveCanonicalIdentity = resolveCanonicalUserId,
  now = () => new Date(),
  maxTracks = TICO_PLAYLIST.maxTracksPerUser,
} = {}) {
  if (!Model || typeof Model.findOne !== 'function' ||
      typeof Model.findOneAndUpdate !== 'function' ||
      typeof Model.updateOne !== 'function') {
    throw new TypeError('Informe um modelo de playlist válido.');
  }
  if (!audioStorage || typeof audioStorage.resolveAssetId !== 'function' ||
      typeof audioStorage.saveAudio !== 'function' ||
      typeof audioStorage.getAudio !== 'function') {
    throw new TypeError('Informe um armazenamento de áudio válido.');
  }
  if (typeof getSubscription !== 'function') {
    throw new TypeError('Informe uma consulta de assinatura comunitária válida.');
  }
  if (typeof resolveCanonicalIdentity !== 'function') {
    throw new TypeError('Informe um resolvedor de identidade canónica válido.');
  }
  if (!Number.isInteger(maxTracks) || maxTracks < 1 ||
      maxTracks > TICO_PLAYLIST.maxTracksPerUser) {
    throw new RangeError('O limite de músicas deve estar entre 1 e 20.');
  }

  const normalizedRole = String(role).trim().toLowerCase();
  const normalizedInstanceId = String(instanceId || '').trim().toLowerCase();

  async function checkAvailability(groupId = null) {
    if (normalizedRole !== 'secondary' || !normalizedInstanceId ||
        normalizedInstanceId === 'primary') {
      return { available: false, reason: 'COMMUNITY_ONLY' };
    }
    if (!audioStorage.enabled) {
      return { available: false, reason: 'LOCAL_ONLY' };
    }

    let subscription;
    try {
      subscription = await getSubscription(normalizedInstanceId);
    } catch (error) {
      return { available: false, reason: 'SUBSCRIPTION_UNAVAILABLE', error };
    }

    if (!subscription || subscription.instanceId !== normalizedInstanceId ||
        !assinaturaComunidadeAtiva(subscription, now())) {
      return { available: false, reason: 'INACTIVE_SUBSCRIPTION' };
    }
    if (!validDedicatedNumber(subscription.dedicatedNumber)) {
      return { available: false, reason: 'DEDICATED_NUMBER_NOT_CONFIGURED' };
    }

    const normalizedGroupId = typeof groupId === 'string' ? groupId.trim() : '';
    if (normalizedGroupId.endsWith('@g.us')) {
      const linkedGroups = Array.isArray(subscription.groups)
        ? subscription.groups.map(group => typeof group === 'string' ? group : group?.groupId)
          .filter(value => typeof value === 'string')
        : [];
      if (!linkedGroups.includes(normalizedGroupId)) {
        return { available: false, reason: 'GROUP_NOT_LINKED' };
      }
    }
    return { available: true, reason: null, subscription };
  }

  async function normalizeUser(userJid) {
    const normalized = normalizarJidUsuario(userJid);
    if (!normalized) return null;
    try {
      const canonical = await resolveCanonicalIdentity(normalized);
      return normalizarJidUsuario(canonical) || normalized;
    } catch {
      return normalized;
    }
  }

  async function findPlaylist(normalizedUser) {
    if (!normalizedUser) return null;
    const query = Model.findOne({
      instanceId: normalizedInstanceId,
      userJid: normalizedUser,
    });
    const found = await query;
    return clonePlaylist(found);
  }

  async function listPlaylist(userJid, groupId = null) {
    const access = await checkAvailability(groupId);
    if (!access.available) return { ok: false, reason: access.reason };
    const normalizedUser = await normalizeUser(userJid);
    if (!normalizedUser) return { ok: false, reason: 'INVALID_USER' };

    const playlist = await findPlaylist(normalizedUser);
    return {
      ok: true,
      tracks: Array.isArray(playlist?.tracks) ? playlist.tracks : [],
      count: playlist?.tracks?.length || 0,
      limit: maxTracks,
    };
  }

  async function saveTrack(userJid, pending, groupId = null) {
    const access = await checkAvailability(groupId);
    if (!access.available) return { ok: false, reason: access.reason };
    const normalizedUser = await normalizeUser(userJid);
    if (!normalizedUser) return { ok: false, reason: 'INVALID_USER' };
    if (!Buffer.isBuffer(pending?.audioBuffer) || pending.audioBuffer.length === 0) {
      return { ok: false, reason: 'MUSIC_UNAVAILABLE' };
    }

    const current = await findPlaylist(normalizedUser);
    const currentTracks = Array.isArray(current?.tracks) ? current.tracks : [];
    const assetId = audioStorage.resolveAssetId({
      cacheKey: pending.cacheKey,
      sourceId: pending.meta?.id || pending.meta?.webpage_url,
      audioBuffer: pending.audioBuffer,
    });
    if (!assetId) return { ok: false, reason: 'MUSIC_UNAVAILABLE' };

    const existing = currentTracks.find(track => track.assetId === assetId);
    if (existing) {
      return {
        ok: true,
        status: 'ALREADY_SAVED',
        track: existing,
        count: currentTracks.length,
        limit: maxTracks,
      };
    }
    if (currentTracks.length >= maxTracks) {
      return {
        ok: false,
        reason: 'PLAYLIST_FULL',
        count: currentTracks.length,
        limit: maxTracks,
      };
    }

    const stored = await audioStorage.saveAudio({
      assetId,
      cacheKey: pending.cacheKey,
      sourceId: pending.meta?.id || pending.meta?.webpage_url,
      audioBuffer: pending.audioBuffer,
    });
    if (!stored) return { ok: false, reason: 'LOCAL_STORAGE_UNAVAILABLE' };

    const track = normalizeTrackMetadata(pending, stored.assetId, now());
    const filter = {
      instanceId: normalizedInstanceId,
      userJid: normalizedUser,
      'tracks.assetId': { $ne: stored.assetId },
      ['tracks.' + (maxTracks - 1)]: { $exists: false },
    };
    const update = {
      $push: { tracks: track },
      $setOnInsert: {
        instanceId: normalizedInstanceId,
        userJid: normalizedUser,
      },
    };

    let updated;
    try {
      updated = await Model.findOneAndUpdate(filter, update, {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
        runValidators: true,
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }

    if (!updated) {
      const latest = await findPlaylist(normalizedUser);
      const latestTracks = Array.isArray(latest?.tracks) ? latest.tracks : [];
      const duplicate = latestTracks.find(item => item.assetId === stored.assetId);
      if (duplicate) {
        return {
          ok: true,
          status: 'ALREADY_SAVED',
          track: duplicate,
          count: latestTracks.length,
          limit: maxTracks,
        };
      }
      if (latestTracks.length >= maxTracks) {
        return {
          ok: false,
          reason: 'PLAYLIST_FULL',
          count: latestTracks.length,
          limit: maxTracks,
        };
      }

      // Um primeiro upsert concorrente pode vencer a restrição única da playlist.
      // Repetimos sem upsert, mantendo os filtros de duplicidade e capacidade.
      updated = await Model.findOneAndUpdate({
        ...filter,
      }, update, {
        upsert: false,
        new: true,
        runValidators: true,
      });
    }

    if (!updated) {
      const latest = await findPlaylist(normalizedUser);
      return {
        ok: false,
        reason: (latest?.tracks?.length || 0) >= maxTracks
          ? 'PLAYLIST_FULL'
          : 'SAVE_CONFLICT',
        count: latest?.tracks?.length || 0,
        limit: maxTracks,
      };
    }

    const playlist = clonePlaylist(updated);
    return {
      ok: true,
      status: 'SAVED',
      track: playlist.tracks?.find(item => item.assetId === stored.assetId) || track,
      count: playlist.tracks?.length || 0,
      limit: maxTracks,
    };
  }

  async function getTrackByPosition(userJid, position, groupId = null) {
    const access = await checkAvailability(groupId);
    if (!access.available) return { ok: false, reason: access.reason };
    const normalizedUser = await normalizeUser(userJid);
    const index = Number(position) - 1;
    if (!normalizedUser) return { ok: false, reason: 'INVALID_USER' };
    if (!Number.isInteger(index) || index < 0) {
      return { ok: false, reason: 'INVALID_POSITION' };
    }

    const playlist = await findPlaylist(normalizedUser);
    const track = playlist?.tracks?.[index] || null;
    if (!track) {
      return {
        ok: false,
        reason: 'TRACK_NOT_FOUND',
        count: playlist?.tracks?.length || 0,
      };
    }
    return { ok: true, track, position: index + 1 };
  }

  async function getAudioByPosition(userJid, position, groupId = null) {
    const selected = await getTrackByPosition(userJid, position, groupId);
    if (!selected.ok) return selected;
    const audioBuffer = await audioStorage.getAudio(selected.track.assetId);
    if (!audioBuffer?.length) {
      return { ok: false, reason: 'AUDIO_MISSING', track: selected.track };
    }
    return { ...selected, audioBuffer };
  }

  async function removeTrack(userJid, position, groupId = null) {
    const selected = await getTrackByPosition(userJid, position, groupId);
    if (!selected.ok) return selected;
    const normalizedUser = await normalizeUser(userJid);
    if (!normalizedUser) return { ok: false, reason: 'INVALID_USER' };
    await Model.updateOne({
      instanceId: normalizedInstanceId,
      userJid: normalizedUser,
    }, {
      $pull: { tracks: { assetId: selected.track.assetId } },
    });
    // O arquivo não é apagado: outras playlists podem referenciar o mesmo asset.
    return { ok: true, removedTrack: selected.track, position: selected.position };
  }

  async function clearPlaylist(userJid, groupId = null, expectedAssetIds = null) {
    const access = await checkAvailability(groupId);
    if (!access.available) return { ok: false, reason: access.reason };
    const normalizedUser = await normalizeUser(userJid);
    if (!normalizedUser) return { ok: false, reason: 'INVALID_USER' };

    const playlist = await findPlaylist(normalizedUser);
    const tracks = Array.isArray(playlist?.tracks) ? playlist.tracks : [];
    const currentAssetIds = tracks.map(track => track.assetId);
    const removedCount = currentAssetIds.length;

    if (Array.isArray(expectedAssetIds)) {
      const unchanged = currentAssetIds.length === expectedAssetIds.length &&
        currentAssetIds.every((assetId, index) => assetId === expectedAssetIds[index]);
      if (!unchanged) return { ok: false, reason: 'PLAYLIST_CHANGED' };
      if (!removedCount) return { ok: true, removedCount: 0 };

      const result = await Model.updateOne({
        instanceId: normalizedInstanceId,
        userJid: normalizedUser,
        $expr: {
          $eq: [
            { $map: { input: '$tracks', as: 'track', in: '$$track.assetId' } },
            expectedAssetIds,
          ],
        },
      }, { $set: { tracks: [] } });
      const matchedCount = result?.matchedCount ?? result?.n ?? 0;
      if (!matchedCount) return { ok: false, reason: 'PLAYLIST_CHANGED' };
    } else if (removedCount) {
      await Model.updateOne({
        instanceId: normalizedInstanceId,
        userJid: normalizedUser,
      }, { $set: { tracks: [] } });
    }

    // Os arquivos permanecem no acervo compartilhado para proteger referências de outros usuários.
    return { ok: true, removedCount };
  }

  return Object.freeze({
    instanceId: normalizedInstanceId,
    maxTracks,
    checkAvailability,
    listPlaylist,
    saveTrack,
    getTrackByPosition,
    getAudioByPosition,
    removeTrack,
    clearPlaylist,
  });
}

const ticoPlaylistService = createTicoPlaylistService();

module.exports = {
  COMMUNITY_SUBSCRIPTIONS_COLLECTION,
  getDefaultSubscriptionLookup,
  createTicoPlaylistService,
  ticoPlaylistService,
};
