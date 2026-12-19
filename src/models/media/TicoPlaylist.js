'use strict';

const mongoose = require('mongoose');
const { TICO_PLAYLIST } = require('../../config/tico-playlist');

const playlistTrackSchema = new mongoose.Schema({
  assetId: {
    type: String,
    required: true,
    match: /^[a-f0-9]{64}$/,
  },
  sourceId: { type: String, default: null, trim: true, maxlength: 300 },
  title: { type: String, required: true, trim: true, maxlength: 240 },
  artist: { type: String, default: null, trim: true, maxlength: 200 },
  album: { type: String, default: null, trim: true, maxlength: 200 },
  duration: { type: Number, default: null, min: 0, max: 86400 },
  sourceUrl: { type: String, default: null, trim: true, maxlength: 1200 },
  savedAt: { type: Date, default: Date.now },
}, { timestamps: false });

const ticoPlaylistSchema = new mongoose.Schema({
  instanceId: {
    type: String,
    required: true,
    trim: true,
    minlength: 3,
    maxlength: 80,
  },
  userJid: {
    type: String,
    required: true,
    trim: true,
    maxlength: 160,
  },
  tracks: {
    type: [playlistTrackSchema],
    default: [],
    validate: [
      {
        validator: tracks => Array.isArray(tracks) &&
          tracks.length <= TICO_PLAYLIST.maxTracksPerUser,
        message: 'Uma playlist pode conter no máximo 20 músicas.',
      },
      {
        validator: tracks => {
          const assetIds = tracks.map(track => track.assetId);
          return new Set(assetIds).size === assetIds.length;
        },
        message: 'Uma música não pode aparecer duas vezes na mesma playlist.',
      },
    ],
  },
}, {
  timestamps: true,
  collection: 'ticoplaylists',
});

ticoPlaylistSchema.index({ instanceId: 1, userJid: 1 }, { unique: true });

const TicoPlaylist = mongoose.models.TicoPlaylist ||
  mongoose.model('TicoPlaylist', ticoPlaylistSchema);

module.exports = TicoPlaylist;
module.exports.ticoPlaylistSchema = ticoPlaylistSchema;
module.exports.playlistTrackSchema = playlistTrackSchema;
