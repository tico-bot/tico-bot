'use strict';

const path = require('path');

const {
  handleMenu,
  handleMenuUtil,
  handleMenuJogos,
  handleMenuBaixar,
  handleMenuRelacionamento,
  handleAlteradores,
  handleMenuFilho,
} = require('./menu');

const { handleLevel, handleLevelToggle, handleRankLevel } = require('./level');
const {
  handleSave, handleSaveRec, handleTiktok, handleAudioDownload,
  handleSom, handlePlayMp4, handlePlayDoc, getYtDlpPath, getYtDlpArgs,
  getFfmpegPath, getFfprobePath,
} = require('./downloads');
const { handleMediafire, handleGoogleDrive } = require('./cloud-downloads');
const { handleLetraMusica } = require('./letras-musica');
const { handleTts } = require('./tts');
const { handleGoogleImageSearch } = require('./google-images');
const { handleCotacoes } = require('./cotacoes');

const { handleCep, handleClima, handleMoeda, handleCalcular, handleTraduzir } = require('./consultas');
const {
  handleQrcode, handleEncurtar, handlePiada, handleFato,
  handleCodigoMorse, handleDecodificarMorse, handleReverseText,
  handleSayFofoca, handleGerarNome,
} = require('./texto-fun');
const { handlePerfil, handleBio } = require('./perfil');
const playlistHandler = require('./playlist');

module.exports = {
  // Menus
  handleMenu,
  handleMenuUtil,
  handleMenuJogos,
  handleMenuBaixar,
  handleMenuRelacionamento,
  handleAlteradores,
  handleMenuFilho,

  // Level & XP
  handleLevel,
  handleLevelToggle,
  handleRankLevel,

  // Downloads & Mídia
  handleSave,
  handleSaveRec,
  handleTiktok,
  handleAudioDownload,
  handleSom,
  handlePlayMp4,
  handlePlayDoc,
  handleMediafire,
  handleGoogleDrive,
  handleLetraMusica,
  handleTts,
  handleGoogleImageSearch,
  getYtDlpPath,
  getYtDlpArgs,
  getFfmpegPath,
  getFfprobePath,

  // Consultas
  handleCep,
  handleClima,
  handleMoeda,
  handleCotacoes,
  handleCalcular,
  handleTraduzir,

  // Texto & Fun
  handleQrcode,
  handleEncurtar,
  handlePiada,
  handleFato,
  handleCodigoMorse,
  handleDecodificarMorse,
  handleReverseText,
  handleSayFofoca,
  handleGerarNome,

  // Perfil & Bio
  handlePerfil,
  handleBio,

  // Tico Playlist
  ...playlistHandler,
};