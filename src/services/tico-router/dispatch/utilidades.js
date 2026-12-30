'use strict';

module.exports = async function dispatchUtilidadesCommands(context, {
  extractPrefixArgs,
  getPrefix,
  diversaoHandler,
  grupoHandler,
  utilidadeHandler,
  downloadsHandler,
  contactNames,
  pendingMusic,
  matchCmd,
  matchCmdStart,
}) {
  const {
    sock,
    msg,
    jid,
    content,
    interactivePlayCommand,
    caption,
    senderJid,
    author,
    senderAlternateJids,
    cmdWord,
    cmd,
    modoInterfaceAtual,
  } = context;

  if(matchCmd(cmdWord,'afk')){
    await require('../../tico-afk').handleAfk({
      sock,msg,content,upsertType:context.upsertType,prefix:getPrefix(jid),
      args:caption.trim().replace(/^\S+\s*/u,''),
    });
    return true;
  }
  if(matchCmd(cmdWord,'diario')||matchCmd(cmdWord,'conquistas')||matchCmd(cmdWord,'titulo')||matchCmd(cmdWord,'titulos')){
    const progress=require('../../../handlers/extras/diario'),args=String(caption||'').trim().replace(/^\S+\s*/,'');
    if(matchCmd(cmdWord,'diario'))await progress.handleDiario(sock,msg,jid);
    else if(matchCmd(cmdWord,'conquistas'))await progress.handleConquistas(sock,msg,jid,args);
    else await progress.handleTitulo(sock,msg,jid,args);return true;
  }
  if(matchCmd(cmdWord,'mural')||matchCmd(cmdWord,'destaque')||matchCmd(cmdWord,'sugestaogrupo')){
    const kind=matchCmd(cmdWord,'mural')?'mural':matchCmd(cmdWord,'destaque')?'highlight':'suggestion';
    await require('../../../handlers/extras/community-board').handleBoard(sock,msg,jid,senderJid,kind,String(caption||'').trim().replace(/^\S+\s*/,''),getPrefix(jid));return true;
  }
  if(matchCmd(cmdWord,'lembrete')||matchCmd(cmdWord,'lembretes')){
    await require('../../../handlers/extras/lembretes').handleLembrete(sock,msg,jid,senderJid,String(caption||'').trim().replace(/^\S+\s*/,''),getPrefix(jid));return true;
  }
  // ── UTILITÁRIOS ────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'level') || matchCmd(cmdWord, 'nivel') || matchCmd(cmdWord, 'mylevel') || matchCmd(cmdWord, 'meunivel')) {
    const levelArgs = caption.trim().split(/\s+/).slice(1).join(' ').trim();
    if (levelArgs) {
      const isAdminLevel = await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false);
      await utilidadeHandler.handleLevelToggle(sock, msg, jid, levelArgs, isAdminLevel);
    } else {
      await utilidadeHandler.handleLevel(sock, msg, jid);
    }
    return true;
  }
  if (matchCmd(cmdWord, 'ranklevel') || matchCmd(cmdWord, 'ranknivel') || matchCmd(cmdWord, 'rankxp') || matchCmd(cmdWord, 'toplevel') || matchCmd(cmdWord, 'topnivel'))
    { await utilidadeHandler.handleRankLevel(sock, msg, jid, contactNames); return true; }
  if (matchCmd(cmdWord, 'alteradores'))  { await utilidadeHandler.handleAlteradores(sock, msg, jid, getPrefix); return true; }
  if (matchCmdStart(cmd, 'qrcode ')      || matchCmd(cmdWord, 'qrcode'))      { await utilidadeHandler.handleQrcode(sock, msg, jid, caption);       return true; }
  if (matchCmdStart(cmd, 'encurtar ')    || matchCmd(cmdWord, 'encurtar'))    { await utilidadeHandler.handleEncurtar(sock, msg, jid, caption);     return true; }
  if (matchCmdStart(cmd, 'cep ')         || matchCmd(cmdWord, 'cep'))         { await utilidadeHandler.handleCep(sock, msg, jid, caption);          return true; }
  if (matchCmdStart(cmd, 'clima ')       || matchCmd(cmdWord, 'clima'))       { await utilidadeHandler.handleClima(sock, msg, jid, caption);        return true; }
  if (matchCmd(cmdWord, 'moedas'))       { await utilidadeHandler.handleCotacoes(sock, msg, jid);                    return true; }
  if (matchCmdStart(cmd, 'calcular ')    || matchCmd(cmdWord, 'calcular'))    { await utilidadeHandler.handleCalcular(sock, msg, jid, caption);     return true; }
  if (matchCmdStart(cmd, 'traduzir ')    || matchCmd(cmdWord, 'traduzir'))    { await utilidadeHandler.handleTraduzir(sock, msg, jid, caption);     return true; }
  if (matchCmdStart(cmd, 'tts ') || matchCmd(cmdWord, 'tts')) {
    await utilidadeHandler.handleTts(
      sock, msg, jid, extractPrefixArgs(caption, 'tts', jid), content,
    );
    return true;
  }
  if (matchCmd(cmdWord, 'piada'))                                             { await utilidadeHandler.handlePiada(sock, msg, jid);                 return true; }
  if (matchCmd(cmdWord, 'fato'))                                              { await utilidadeHandler.handleFato(sock, msg, jid);                  return true; }

  if (matchCmdStart(cmd, 'codigomorse ') || matchCmd(cmdWord, 'codigomorse') ||
      matchCmdStart(cmd, 'morse ')        || matchCmd(cmdWord, 'morse'))
    { await utilidadeHandler.handleCodigoMorse(sock, msg, jid, caption); return true; }

  if (matchCmdStart(cmd, 'decodificarmorse ') || matchCmd(cmdWord, 'decodificarmorse') ||
      matchCmdStart(cmd, 'demorse ')           || matchCmd(cmdWord, 'demorse'))
    { await utilidadeHandler.handleDecodificarMorse(sock, msg, jid, caption); return true; }

  if (matchCmdStart(cmd, 'inverter ') || matchCmd(cmdWord, 'inverter'))
    { await utilidadeHandler.handleReverseText(sock, msg, jid, caption); return true; }

  if (matchCmdStart(cmd, 'fofoca ') || matchCmd(cmdWord, 'fofoca'))
    { await utilidadeHandler.handleSayFofoca(sock, msg, content, jid, author, contactNames); return true; }

  if (matchCmdStart(cmd, 'gerarnome ') || matchCmd(cmdWord, 'gerarnome'))
    { await utilidadeHandler.handleGerarNome(sock, msg, jid, caption); return true; }

  if (matchCmdStart(cmd, 'moeda ')) {
    const args = caption.replace(/^[!.,\/]moeda\s*/i, '').trim().split(/\s+/);
    if (args.length >= 3 && !isNaN(parseFloat(args[0])))
      { await utilidadeHandler.handleMoeda(sock, msg, jid, caption); }
    else
      { await diversaoHandler.handleMoeda(sock, msg, jid); }
    return true;
  }
  if (matchCmd(cmdWord, 'moeda')) { await diversaoHandler.handleMoeda(sock, msg, jid); return true; }

  // ── DOWNLOADS ─────────────────────────────────────────────────
  if (matchCmdStart(cmd, 'tiktok'))
    { await utilidadeHandler.handleTiktok(sock, msg, jid, caption, getPrefix); return true; }
  if (matchCmd(cmdWord, 'mediafire') || matchCmdStart(cmd, 'mediafire '))
    { await utilidadeHandler.handleMediafire(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'googledriver') || matchCmdStart(cmd, 'googledriver '))
    { await utilidadeHandler.handleGoogleDrive(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'save') || matchCmdStart(cmd, 'save '))
    { await utilidadeHandler.handleSave(sock, msg, jid, caption); return true; }
  if (matchCmdStart(cmd, 'saverec'))
    { await utilidadeHandler.handleSaveRec(sock, msg, jid, caption, author); return true; }
  if (matchCmdStart(cmd, 'audio'))
    { await utilidadeHandler.handleAudioDownload(sock, msg, jid, caption); return true; }
  const isPlayCommand = matchCmdStart(cmd, 'play ');
  if (matchCmdStart(cmd, 'som ') || matchCmd(cmdWord, 'som') || isPlayCommand)
    { await utilidadeHandler.handleSom(sock, msg, jid, caption, getPrefix, pendingMusic, { modoInterface: modoInterfaceAtual }); return true; }
  if (matchCmd(cmdWord, 'playmp4')) {
    const tokenPlay = interactivePlayCommand.match(/^\/playmp4 ([a-f0-9]{16})$/i)?.[1] || null;
    await utilidadeHandler.handlePlayMp4(sock, msg, jid, getPrefix, pendingMusic, tokenPlay);
    return true;
  }
  if (matchCmd(cmdWord, 'playdoc')) {
    const tokenPlay = interactivePlayCommand.match(/^\/playdoc ([a-f0-9]{16})$/i)?.[1] || null;
    await utilidadeHandler.handlePlayDoc(sock, msg, jid, getPrefix, pendingMusic, tokenPlay);
    return true;
  }
  if (matchCmd(cmdWord, 'playlist-add')) {
    const tokenPlaylist = interactivePlayCommand.match(/^\/playlist-add ([a-f0-9]{16})$/i)?.[1] || null;
    await downloadsHandler.handlePlaylistSave(sock, msg, jid, pendingMusic, tokenPlaylist);
    return true;
  }
  if (matchCmd(cmdWord, 'playlist-clear-confirm') || matchCmd(cmdWord, 'playlist-clear-cancel')) {
    const tokenPlaylist = interactivePlayCommand.match(/^\/playlist-clear-(?:confirm|cancel) ([a-f0-9]{16})$/i)?.[1] || null;
    const decision = matchCmd(cmdWord, 'playlist-clear-confirm') ? 'confirm' : 'cancel';
    await utilidadeHandler.handlePlaylistClearConfirmation(sock, msg, jid, tokenPlaylist, decision);
    return true;
  }
  if (matchCmd(cmdWord, 'playlist')) {
    await utilidadeHandler.handlePlaylist(sock, msg, jid, caption);
    return true;
  }
  if (['letramúsica', 'letramusica', 'letramsc'].some((name) => matchCmd(cmdWord, name)))
    { await utilidadeHandler.handleLetraMusica(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'pinterest') || matchCmd(cmdWord, 'pinterest2'))
    { await downloadsHandler.handlePinterest(sock, msg, jid, caption); return true; }

  return false;
};
