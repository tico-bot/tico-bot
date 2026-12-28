'use strict';

const { getPendingMusicKeys, findPendingMusicForMessage, storePendingMusicForMessage } = require('./downloads/pendentes');
const { setLogger, log } = require('./downloads/log');
const { isPublicAddress, validateExternalUrl, requestExternalResponse } = require('./downloads/rede');
const {
  getFfmpegPath,
  getFfprobePath,
  getYtDlpYouTubeArgs,
  getYtDlpFfmpegLocation,
  getYtDlpArgs,
  getYtDlpPath,
} = require('./downloads/binarios');
const {
  isYouTubeTarget,
  isXUrl,
  buildXVideoArgs,
  getSplayPlatform,
  buildSplayVideoArgs,
  buildTikTokVideoArgs,
} = require('./downloads/plataformas');
const {
  normalizeYoutubeCookies,
  normalizeTikTokCookies,
  createTikTokCookieContext,
  normalizeInstagramCookies,
  createInstagramCookieContext,
  normalizeXCookies,
  createXCookieContext,
  createYoutubeCookieContext,
  argsWithoutYoutubeCookies,
} = require('./downloads/cookies');
const { parseYtDlpJson, getMusicNotFoundMessage, getYtDlpUserError } = require('./downloads/metadados');
const {
  formatarMensagemDownloadCompacta,
  formatarMensagemAudio,
  buildPlayMp4Caption,
  buildTiktokCaption,
} = require('./downloads/legendas');
const { handleSave, handleSaveRec } = require('./downloads/salvar');
const { handlePinterest } = require('./downloads/pinterest');
const {
  formatTikTokPhotoDate,
  buildTikTokPhotoCaption,
  listTiktokPhotoFiles,
  isTikTokPhotoUrl,
  buildTikTokPhotoArgs,
  buildTikTokPhotoAudioArgs,
  listTikTokAudioFiles,
  handleTiktok,
} = require('./downloads/tiktok');
const { getQuotedStickerContext, getQuotedVideoContext } = require('./downloads/citacoes');
const { handleAudioDownload } = require('./downloads/audio');
const { getYoutubeAudioForSticker, downloadVideoForSoundSticker } = require('./downloads/youtube');
const {
  formatarResultadoPlay,
  enviarApresentacaoPlay,
  handleSom,
  handlePlaylistSave,
  handlePlayMp4,
  handlePlayDoc,
} = require('./downloads/play');
const { limparTmpAntigos } = require('./downloads/temporarios');

// ──────────────────────────────────────────────────────────────────────────────

// ─── Wrapper de segurança ───────────────────────────────────────────────────
// Garante que QUALQUER erro não tratado dentro de um handler de download:
//  1) não deixe a reação ⏳ travada pro usuário pra sempre;
//  2) avise o usuário em vez de falhar em silêncio;
//  3) seja logado de forma consistente.
function safeHandler(fn) {
  const wrapped = async function (...args) {
    const [sock, msg, jid] = args;
    try {
      return await fn(...args);
    } catch (err) {
      log.error(`❌ Erro em ${fn.name || 'handler de download'}: ${err.message}`);
      try {
        await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
        await sock.sendMessage(
          jid,
          {
            text: fn.name === 'handleAudioDownload'
              ? formatarMensagemAudio('❌ *ERRO AO PROCESSAR O DOWNLOAD*\nNão consegui concluir esse pedido agora. Confira o link e tente novamente em instantes.')
              : ['handleSave', 'handleTiktok'].includes(fn.name)
                ? formatarMensagemDownloadCompacta('❌ *ERRO AO PROCESSAR O DOWNLOAD*\nNão consegui concluir esse pedido agora. Confira o link e tente novamente em instantes.')
                : '❌ *ERRO AO PROCESSAR O DOWNLOAD*\nNão consegui concluir esse pedido agora. Confira o link e tente novamente em instantes.',
          },
          { quoted: msg }
        );
      } catch (notifyErr) {
        log.error('❌ Falha até ao notificar erro ao usuário:', notifyErr.message);
      }
    }
  };
  Object.defineProperty(wrapped, 'name', { value: fn.name });
  return wrapped;
}

module.exports = {
  setLogger,
  handleSave:          safeHandler(handleSave),
  handleSaveRec:       safeHandler(handleSaveRec),
  handleTiktok:        safeHandler(handleTiktok),
  handleAudioDownload: safeHandler(handleAudioDownload),
  handleSom:           safeHandler(handleSom),
  handlePlaylistSave:  safeHandler(handlePlaylistSave),
  handlePlayMp4:       safeHandler(handlePlayMp4),
  handlePlayDoc:       safeHandler(handlePlayDoc),
  handlePinterest:     safeHandler(handlePinterest),
  getYoutubeAudioForSticker,
  downloadVideoForSoundSticker,
  _getSplayPlatform: getSplayPlatform,
  _buildSplayVideoArgs: buildSplayVideoArgs,
  _formatarResultadoPlay: formatarResultadoPlay,
  _enviarApresentacaoPlay: enviarApresentacaoPlay,
  getYtDlpPath,
  getYtDlpArgs,
  _getPendingMusicKeys: getPendingMusicKeys,
  _createYoutubeCookieContext: createYoutubeCookieContext,
  _normalizeTikTokCookies: normalizeTikTokCookies,
  _createTikTokCookieContext: createTikTokCookieContext,
  _argsWithoutYoutubeCookies: argsWithoutYoutubeCookies,
  _findPendingMusicForMessage: findPendingMusicForMessage,
  _getQuotedVideoContext: getQuotedVideoContext,
  _getQuotedStickerContext: getQuotedStickerContext,
  _storePendingMusicForMessage: storePendingMusicForMessage,
  _getYtDlpFfmpegLocation: getYtDlpFfmpegLocation,
  getYtDlpYouTubeArgs,
  _normalizeYoutubeCookies: normalizeYoutubeCookies,
  _normalizeInstagramCookies: normalizeInstagramCookies,
  _createInstagramCookieContext: createInstagramCookieContext,
  _normalizeXCookies: normalizeXCookies,
  _createXCookieContext: createXCookieContext,
  _isXUrl: isXUrl,
  _buildXVideoArgs: buildXVideoArgs,
  _parseYtDlpJson: parseYtDlpJson,
  _isYouTubeTarget: isYouTubeTarget,
  _getYtDlpUserError: getYtDlpUserError,
  _getMusicNotFoundMessage: getMusicNotFoundMessage,
  getFfmpegPath,
  getFfprobePath,
  limparTmpAntigos,
  _isPublicAddress: isPublicAddress,
  _validateExternalUrl: validateExternalUrl,
  _requestExternalResponse: requestExternalResponse,
  _listTiktokPhotoFiles: listTiktokPhotoFiles,
  _isTikTokPhotoUrl: isTikTokPhotoUrl,
  _buildTikTokPhotoArgs: buildTikTokPhotoArgs,
  _buildTikTokPhotoCaption: buildTikTokPhotoCaption,
  _formatTikTokPhotoDate: formatTikTokPhotoDate,
  _buildTikTokPhotoAudioArgs: buildTikTokPhotoAudioArgs,
  _listTikTokAudioFiles: listTikTokAudioFiles,
  _buildTikTokVideoArgs: buildTikTokVideoArgs,
  _buildTikTokCaption: buildTiktokCaption,
  _buildPlayMp4Caption: buildPlayMp4Caption,
  _formatarMensagemDownloadCompacta: formatarMensagemDownloadCompacta,
};
