'use strict';

module.exports = async function dispatchGrupoCommands(context, {
  groupActivityCount,
  autoStickerGroups,
  contarCmd,
  saveData,
  matchPrefixCmd,
  extractPrefixArgs,
  getPrefix,
  grupoHandler,
  contactNames,
  matchCmd,
  matchCmdStart,
}) {
  const {
    sock,
    msg,
    jid,
    botJid,
    content,
    caption,
    senderJid,
    author,
    identidadeContador,
    cmdWord,
    cmd,
  } = context;

  // ── GRUPO & MODERAÇÃO ──────────────────────────────────────────
  if (matchCmd(cmdWord, 'blockcmd')) {
    await require('../../../handlers/grupo/blockcmd').handleBlockcmd(sock, msg, jid, extractPrefixArgs(caption, 'blockcmd', jid), getPrefix(jid));
    return true;
  }
  if (matchCmd(cmdWord, 'aceitar') || matchCmdStart(cmd, 'aceitar '))
    { await grupoHandler.handleAceitar(sock, msg, content, jid); return true; }
  if (matchCmd(cmdWord, 'recusar') || matchCmdStart(cmd, 'recusar '))
    { await grupoHandler.handleRecusar(sock, msg, content, jid); return true; }
  if (matchCmd(cmdWord, 'legendaban') || matchCmdStart(cmd, 'legendaban '))
    { await grupoHandler.handleLegendaBan(sock, msg, content, jid, caption); return true; }
  if (matchCmd(cmdWord, 'fundoban') || matchCmdStart(cmd, 'fundoban '))
    { await grupoHandler.handleFundoBan(sock, msg, content, jid, caption); return true; }
  if (matchCmd(cmdWord, 'banconfig'))
    { await grupoHandler.handleBanConfig(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'banpadrao'))
    { await grupoHandler.handleBanPadrao(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'ban') || matchCmdStart(cmd, 'ban ')) {
    const configBanLoader = () => grupoHandler.obterConfigBan(jid).catch(error => {
      console.warn('[router] Não consegui carregar a personalização do /ban:', error?.message || error);
      return null;
    });
    await grupoHandler.handleBan(sock, msg, content, jid, botJid, contactNames, configBanLoader);
    return true;
  }
  if (matchCmd(cmdWord, 'idgrupo'))
    { await grupoHandler.handleIdGrupo(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'mutados'))
    { await grupoHandler.handleMutados(sock, msg, jid, contactNames); return true; }
  if (matchCmd(cmdWord, 'mute') || matchCmdStart(cmd, 'mute '))
    { await grupoHandler.handleMute(sock, msg, content, jid, botJid, contactNames); return true; }
  if (matchCmd(cmdWord, 'desmute') || matchCmdStart(cmd, 'desmute '))
    { await grupoHandler.handleDesmute(sock, msg, content, jid, botJid, contactNames); return true; }
  if (matchCmd(cmdWord, 'promovermoderador') || matchCmdStart(cmd, 'promovermoderador '))
    { await grupoHandler.handlePromoverModerador(sock, msg, content, jid, botJid, contactNames); return true; }
  if (matchCmd(cmdWord, 'rebaixarmoderador') || matchCmdStart(cmd, 'rebaixarmoderador '))
    { await grupoHandler.handleRebaixarModerador(sock, msg, content, jid, botJid, contactNames); return true; }
  if (matchCmd(cmdWord, 'moderadores'))
    { await grupoHandler.handleModeradores(sock, msg, jid, contactNames); return true; }
  if (matchCmd(cmdWord, 'promover') || matchCmdStart(cmd, 'promover '))
    { await grupoHandler.handlePromoverRebaixar(sock, msg, content, jid, 'promote', botJid, contactNames); return true; }
  if (matchCmd(cmdWord, 'rebaixar') || matchCmdStart(cmd, 'rebaixar '))
    { await grupoHandler.handlePromoverRebaixar(sock, msg, content, jid, 'demote', botJid, contactNames); return true; }
  if (matchCmd(cmdWord, 'grupinfo') || matchCmd(cmdWord, 'grupoinfo'))
    { await grupoHandler.handleGrupInfo(sock, msg, jid, contactNames); return true; }
  if (matchCmd(cmdWord, 'listaadm'))
    { await grupoHandler.handleListaAdm(sock, msg, jid, contactNames); return true; }
  if (matchCmd(cmdWord, 'listamembros'))
    { await grupoHandler.handleListaMembros(sock, msg, jid, contactNames); return true; }
  if (matchCmd(cmdWord, 'tempo') || matchCmdStart(cmd, 'tempo '))
    { await grupoHandler.handleTempo(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmd(cmdWord, 'adv') || matchCmd(cmdWord, 'advertencia'))
    { await grupoHandler.handleAdvertencia(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'reportar') || matchCmdStart(cmd, 'reportar '))
    { await grupoHandler.handleReportar(sock, msg, content, jid, contactNames, botJid); return true; }
  if (matchCmd(cmdWord, 'rmreporte') || matchCmdStart(cmd, 'rmreporte '))
    { await grupoHandler.handleRemoverReporte(sock, msg, content, jid, contactNames, botJid); return true; }
  if (matchCmd(cmdWord, 'limparwarns') || matchCmd(cmdWord, 'clearwarns') || matchCmdStart(cmd, 'limparwarns ') || matchCmdStart(cmd, 'clearwarns '))
    { await grupoHandler.handleLimparWarns(sock, msg, content, jid, botJid); return true; }
  if (matchCmd(cmdWord, 'delete') || matchCmd(cmdWord, 'd'))
    { await grupoHandler.handleApagarMsg(sock, msg, content, jid); return true; }
  if (matchCmd(cmdWord, 'todos') || matchCmdStart(cmd, 'todos '))
    { await grupoHandler.handleTodos(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'avisar') || matchCmdStart(cmd, 'avisar '))
    { await grupoHandler.handleAvisar(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'fixargrupo') || matchCmdStart(cmd, 'fixargrupo '))
    { await grupoHandler.handleFixarGrupo(sock, msg, content, jid, caption); return true; }
  if (matchCmd(cmdWord, 'sorteio') || matchCmdStart(cmd, 'sorteio '))
    { await grupoHandler.handleSorteio(sock, msg, content, jid, botJid, contactNames, caption); return true; }
  if(matchCmd(cmdWord,'temporada')||matchCmd(cmdWord,'temporadas')){await require('../../../handlers/extras/temporada').handleTemporada(sock,msg,jid,senderJid,String(caption||'').trim().replace(/^\S+\s*/,''),getPrefix(jid));return true;}
  if(matchCmd(cmdWord,'evento')||matchCmd(cmdWord,'eventos')){await require('../../../handlers/extras/agenda-eventos').handleEvento(sock,msg,jid,senderJid,String(caption||'').trim().replace(/^\S+\s*/,''),getPrefix(jid));return true;}
  if (matchCmd(cmdWord, 'enquete') || matchCmdStart(cmd, 'enquete '))
    { await grupoHandler.handleEnquete(sock, msg, jid, caption); return true; }
  if (matchPrefixCmd(caption, 'fotogp', jid) || matchPrefixCmd(caption, 'setfotogp', jid))
    { await grupoHandler.handleFotoGrupo(sock, msg, content, jid); return true; }
  if (matchCmd(cmdWord, 'antilink') || matchCmdStart(cmd, 'antilink '))
    { await grupoHandler.handleAntiLink(sock, msg, content, jid); return true; }
  if (matchCmd(cmdWord, 'antidelete') || matchCmdStart(cmd, 'antidelete '))
    { await grupoHandler.handleAntiDelete(sock, msg, content, jid); return true; }
  if (matchCmd(cmdWord, 'antiedit') || matchCmdStart(cmd, 'antiedit '))
    { await grupoHandler.handleAntiEdit(sock, msg, content, jid); return true; }
  if (matchPrefixCmd(caption, 'gatilho', jid)) {
    await grupoHandler.handleGatilhos(
      sock, msg, content, jid,
      extractPrefixArgs(caption, 'gatilho', jid),
      getPrefix(jid),
    );
    return true;
  }
  if (matchCmd(cmdWord, 'antilinkgp') || matchCmdStart(cmd, 'antilinkgp '))
    { await grupoHandler.handleAntiLinkGp(sock, msg, content, jid); return true; }
  const contentFilterCommand = grupoHandler.CONTENT_FILTER_COMMANDS.find(command =>
    matchCmd(cmdWord, command) || matchCmdStart(cmd, command + ' ')
  );
  if (contentFilterCommand) {
    await grupoHandler.handleContentFilter(sock, msg, content, jid, contentFilterCommand);
    return true;
  }
  if (matchCmd(cmdWord, 'permlink') || matchCmdStart(cmd, 'permlink '))
    { await grupoHandler.handlePermLink(sock, msg, content, jid); return true; }
  if (matchCmd(cmdWord, 'rmpermlink') || matchCmdStart(cmd, 'rmpermlink '))
    { await grupoHandler.handleRemovePermLink(sock, msg, content, jid); return true; }
  if (matchCmd(cmdWord, 'listlinkbranco'))
    { await grupoHandler.handleListLinkBranco(sock, msg, jid, getPrefix(jid)); return true; }
  if (matchCmd(cmdWord, 'autosticker') || matchCmdStart(cmd, 'autosticker '))
    { await grupoHandler.handleAutoSticker(sock, msg, content, jid, autoStickerGroups, saveData); return true; }
  if (matchCmd(cmdWord, 'slowmode') || matchCmdStart(cmd, 'slowmode '))
    { await grupoHandler.handleSlowMode(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'antiflood') || matchCmdStart(cmd, 'antiflood '))
    { await grupoHandler.handleAntiFlood(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'bvpadrao'))
    { await grupoHandler.handleRestaurarBoasVindasPadrao(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'fundobv') || matchCmdStart(cmd, 'fundobv ') ||
      matchCmd(cmdWord, 'fundoboasvindas') || matchCmdStart(cmd, 'fundoboasvindas '))
    { await grupoHandler.handleFundoBoasVindas(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'legendabvtexto') || matchCmdStart(cmd, 'legendabvtexto '))
    { await grupoHandler.handleLegendaBoasVindasTexto(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'legendabv') || matchCmdStart(cmd, 'legendabv ') ||
      matchCmd(cmdWord, 'legendaboasvindas') || matchCmdStart(cmd, 'legendaboasvindas '))
    { await grupoHandler.handleLegendaBoasVindasFoto(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'bvtexto') || matchCmdStart(cmd, 'bvtexto ') ||
      matchCmd(cmdWord, 'boasvindastexto') || matchCmdStart(cmd, 'boasvindastexto '))
    { await grupoHandler.handleBoasVindasTexto(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'bv') || matchCmdStart(cmd, 'bv ') ||
      matchCmd(cmdWord, 'boasvindas') || matchCmdStart(cmd, 'boasvindas '))
    { await grupoHandler.handleBoasVindasFoto(sock, msg, jid, caption); return true; }
  if (matchPrefixCmd(caption, 'autofechar', jid)) {
    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    const args = extractPrefixArgs(caption, 'autofechar', jid);
    await grupoHandler.handleAutoFecharToggle(sock, msg, jid, args);
    return true;
  }
  if (matchPrefixCmd(caption, 'horarios', jid)) {
    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    await grupoHandler.handleHorariosAutoFechar(sock, msg, jid);
    return true;
  }
  if (matchPrefixCmd(caption, 'limparhorarios', jid)) {
    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    await grupoHandler.handleLimparHorariosAutoFechar(sock, msg, jid);
    return true;
  }
  if (matchPrefixCmd(caption, 'fechar', jid)) {
    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    const args = extractPrefixArgs(caption, 'fechar', jid);
    await grupoHandler.handleFecharAbrir(sock, msg, jid, true, args);
    return true;
  }
  if (matchPrefixCmd(caption, 'abrir', jid)) {
    if (senderJid) contarCmd(senderJid, jid, identidadeContador);
    const args = extractPrefixArgs(caption, 'abrir', jid);
    await grupoHandler.handleFecharAbrir(sock, msg, jid, false, args);
    return true;
  }
  if (matchCmd(cmdWord, 'linkgrupo') || matchCmd(cmdWord, 'linkgp'))
    { await grupoHandler.handleLinkGrupo(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'regras') || matchCmd(cmdWord, 'regrasgrupo'))
    { await grupoHandler.handleRegras(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'setregras') || matchCmdStart(cmd, 'setregras '))
    { await grupoHandler.handleSetRegras(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'adms') || matchCmd(cmdWord, 'marcaradms') || matchCmd(cmdWord, 'chamaradms') || matchCmdStart(cmd, 'adms '))
    { await grupoHandler.handleAdms(sock, msg, jid, caption, contactNames); return true; }
  if (matchCmd(cmdWord, 'rankativo'))
    { await grupoHandler.handleRankingAtividade(sock, msg, jid, groupActivityCount, contactNames); return true; }
  if (matchCmd(cmdWord, 'filtros'))
    { await grupoHandler.handleFiltros(sock, msg, jid); return true; }

  return false;
};
