'use strict';

const figpack = require('../../../handlers/extras/figpack');

async function dispatchFigurinhasCommands(context, {
  stickerCount,
  getPrefix,
  figurinhaHandler,
  gifHandler,
  renomearFigHandler,
  audioStickerHandler,
  matchCmd,
  matchCmdStart,
}) {
  const { sock, msg, jid, content, imageMsg, videoMsg, caption, author, cmdWord, cmd } = context;

  const packArgs = String(caption || '').trim().replace(/^\S+\s*/, '');
  const prefix = () => getPrefix(jid);
  if (matchCmd(cmdWord, 'figlista')) {
    await figpack.handleFigLista(sock, msg, jid, prefix(), packArgs);
    return true;
  }
  if (matchCmd(cmdWord, 'figenviar')) {
    await figpack.handleFigEnviar(sock, msg, jid, packArgs, prefix());
    return true;
  }
  if (matchCmd(cmdWord, 'figsalvar')) {
    await figpack.handleFigSalvar(sock, msg, content, jid, context.senderJid, packArgs, prefix());
    return true;
  }
  if (matchCmd(cmdWord, 'figremover')) {
    await figpack.handleFigRemover(sock, msg, jid, context.senderJid, packArgs, prefix());
    return true;
  }

  // ── FIGURINHAS COM ÁUDIO ──────────────────────────────────────
  if (matchCmd(cmdWord, 'sa25') || matchCmdStart(cmd, 'sa25 ')) {
    await audioStickerHandler.handleVideoSoundSticker(sock, msg, content, jid, author, stickerCount, 'long25');
    return true;
  }
  if (matchCmd(cmdWord, 'sa15') || matchCmdStart(cmd, 'sa15 ')) {
    await audioStickerHandler.handleVideoSoundSticker(sock, msg, content, jid, author, stickerCount, 'long15');
    return true;
  }
  if (matchCmd(cmdWord, 'sa20') || matchCmdStart(cmd, 'sa20 ')) {
    await audioStickerHandler.handleVideoSoundSticker(sock, msg, content, jid, author, stickerCount, 'long');
    return true;
  }
  if (matchCmd(cmdWord, 'sahd')) {
    await audioStickerHandler.handleVideoSoundSticker(sock, msg, content, jid, author, stickerCount, 'hd');
    return true;
  }
  if (matchCmd(cmdWord, 'sa') || matchCmdStart(cmd, 'sa ')) {
    await audioStickerHandler.handleVideoSoundSticker(sock, msg, content, jid, author, stickerCount, 'standard');
    return true;
  }
  if (matchCmd(cmdWord, 'saudio')) {
    await audioStickerHandler.handleSoundStickerImage(sock, msg, content, jid, author);
    return true;
  }
  if (matchCmd(cmdWord, 'cortaraudio')) {
    await audioStickerHandler.handleCutAudio(sock, msg, content, jid, caption);
    return true;
  }
  if (matchCmd(cmdWord, 'splay') || matchCmdStart(cmd, 'splay ')) {
    await audioStickerHandler.handleYoutubeSoundSticker(sock, msg, content, jid, author, stickerCount, caption);
    return true;
  }

  // ── FIGURINHAS ────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'gif')) { await gifHandler.handleGif(sock, msg, content, jid); return true; }
  if (matchCmd(cmdWord, 'roubarfig') || matchCmdStart(cmd, 'roubarfig ')) {
    await renomearFigHandler.handleRoubarFig(sock, msg, content, jid, caption, author, stickerCount);
    return true;
  }

  if (matchCmd(cmdWord, 'rename') || matchCmdStart(cmd, 'rename ') || matchCmd(cmdWord, 'r')) {
    await renomearFigHandler.handleRenameSticker(sock, msg, content, jid, caption, author, stickerCount, {
      autoRename: packArgs ? null : await require('../../tico-media/auto-rename').getAutoRename(context.senderJid),
    });
    return true;
  }

  if (
    (matchCmd(cmd, 's') || matchCmdStart(cmd, 's ')) &&
    (imageMsg || videoMsg || content.extendedTextMessage?.contextInfo?.quotedMessage)
  ) { await figurinhaHandler.handleSticker(sock, msg, content, jid, author, stickerCount); return true; }

  if (
    matchCmd(cmdWord, 'f') &&
    (imageMsg || videoMsg || content.extendedTextMessage?.contextInfo?.quotedMessage)
  ) { await figurinhaHandler.handleSticker(sock, msg, content, jid, author, stickerCount); return true; }

  if (matchCmdStart(cmd, 'desfig'))       { await figurinhaHandler.handleDesfig(sock, msg, content, jid); return true; }
  if (matchCmdStart(cmd, 'estourar'))     { await figurinhaHandler.handleEstourar(sock, msg, content, jid); return true; }
  if (matchCmdStart(cmd, 'brat '))        { await figurinhaHandler.handleBrat(sock, msg, jid, caption, getPrefix, stickerCount, author); return true; }
  if (matchCmdStart(cmd, 'figtexto '))    { await figurinhaHandler.handleFigtexto(sock, msg, jid, caption, getPrefix, stickerCount, author); return true; }
  if (matchCmd(cmdWord, 'attp') || matchCmdStart(cmd, 'attp '))   { await figurinhaHandler.handleAttp(sock, msg, jid, caption, getPrefix, stickerCount, 1, author); return true; }
  if (matchCmd(cmdWord, 'attp2') || matchCmdStart(cmd, 'attp2 ')) { await figurinhaHandler.handleAttp(sock, msg, jid, caption, getPrefix, stickerCount, 2, author); return true; }
  if (matchCmd(cmdWord, 'attp3') || matchCmdStart(cmd, 'attp3 ')) { await figurinhaHandler.handleAttp(sock, msg, jid, caption, getPrefix, stickerCount, 3, author); return true; }
  if (matchCmdStart(cmd, 'qc '))          { await figurinhaHandler.handleQc(sock, msg, jid, caption, getPrefix, stickerCount, 1, author); return true; }
  if (matchCmdStart(cmd, 'qc2 '))         { await figurinhaHandler.handleQc(sock, msg, jid, caption, getPrefix, stickerCount, 2, author); return true; }
  if (matchCmdStart(cmd, 'emojimix'))     { await figurinhaHandler.handleEmojiMix(sock, msg, jid, caption, getPrefix, stickerCount, author); return true; }
  if (matchCmdStart(cmd, 'emoji'))        { await figurinhaHandler.handleEmoji(sock, msg, jid, caption, getPrefix, stickerCount, author); return true; }
  if (matchCmdStart(cmd, 'toimg'))        { await figurinhaHandler.handleToImg(sock, msg, content, jid); return true; }
  if (matchCmdStart(cmd, 'togif'))        { await figurinhaHandler.handleToGif(sock, msg, content, jid); return true; }
  if (matchCmdStart(cmd, 'figemoji'))     { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figemoji',    'emoji meme',      stickerCount, author); return true; }
  if (matchCmdStart(cmd, 'figroblox'))    { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figroblox',   'roblox meme',     stickerCount, author); return true; }
  if (matchCmdStart(cmd, 'figmeme'))      { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figmeme',     'funny meme',      stickerCount, author); return true; }
  if (matchCmdStart(cmd, 'figcoreana'))   { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figcoreana',  'kpop cute',       stickerCount, author); return true; }
  if (matchCmdStart(cmd, 'figraiva'))     { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figraiva',    'angry reaction',  stickerCount, author); return true; }
  if (matchCmdStart(cmd, 'figengracada')) { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figengracada','funny laugh',     stickerCount, author); return true; }
  if (matchCmdStart(cmd, 'figdesenho'))   { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'figdesenho',  'cartoon sticker', stickerCount, author); return true; }
  if (matchCmdStart(cmd, 'fig '))         { await figurinhaHandler.handleFigCategoria(sock, msg, jid, caption, 'fig',         'sticker',         stickerCount, author); return true; }
  if (matchCmdStart(cmd, 'pesquisafig'))  { await figurinhaHandler.handlePesquisaFig(sock, msg, jid, caption, getPrefix, stickerCount, author); return true; }

  return false;
}

const CUSTOM_CREATION = ['s', 'f',
  'brat', 'figtexto', 'attp', 'attp2', 'attp3', 'qc', 'qc2', 'emojimix', 'emoji'];
module.exports = async function dispatchStickerPreferences(context, deps) {
  const preferences = require('../../tico-media/auto-rename');
  if (deps.matchCmd(context.cmdWord, 'autorename')) {
    await preferences.handleAutoRename(context.sock, context.msg, context.jid, context.senderJid,
      String(context.caption || '').trim().replace(/^\S+\s*/, ''), deps.getPrefix(context.jid));
    return true;
  }
  if (CUSTOM_CREATION.some(command => deps.matchCmd(context.cmdWord, command))) {
    const preference = await preferences.getAutoRename(context.senderJid);
    return require('../../tico-media/sticker-metadata').withAutoRenameMetadata(preference,
      () => dispatchFigurinhasCommands(context, deps));
  }
  return dispatchFigurinhasCommands(context, deps);
};
