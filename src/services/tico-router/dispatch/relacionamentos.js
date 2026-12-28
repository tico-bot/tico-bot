'use strict';

module.exports = async function dispatchRelacionamentosCommands(context, {
  relacionamentos,
  getPrefix,
  diversaoHandler,
  relacionamentoHandler,
  grupoHandler,
  aniversarioHandler,
  pinnedHandler,
  natalHandler,
  contactNames,
  pedidosPendentes,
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
    interfaceOptions,
  } = context;

  // ── RELACIONAMENTO ─────────────────────────────────────────────
  if (matchCmdStart(cmd, 'casar'))
    { await relacionamentoHandler.handleRelacionamento(sock, msg, content, jid, author, 'casamento', relacionamentos, pedidosPendentes, contactNames, interfaceOptions); return true; }
  if (matchCmdStart(cmd, 'namorar'))
    { await relacionamentoHandler.handleRelacionamento(sock, msg, content, jid, author, 'namoro', relacionamentos, pedidosPendentes, contactNames, interfaceOptions); return true; }
  if (matchCmd(cmdWord, 'terminar'))
    { await relacionamentoHandler.handleCancelarCasamento(sock, msg, jid, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'cancelarpedido'))
    { await relacionamentoHandler.handleCancelarPedido(sock, msg, jid, senderJid, pedidosPendentes); return true; }
  if (matchCmd(cmdWord, 'euaceito')) {
    const tokenPedido = interactivePlayCommand.match(/^\/euaceito ([a-f0-9]{16})$/i)?.[1];
    if (tokenPedido) {
      await relacionamentoHandler.handleRespostaPedidoInterativa(
        sock, msg, jid, senderJid, 'accept', tokenPedido, relacionamentos, pedidosPendentes, contactNames
      );
    } else {
      await relacionamentoHandler.handleEuAceito(sock, msg, jid, senderJid, relacionamentos, pedidosPendentes, contactNames);
    }
    return true;
  }
  if (matchCmd(cmdWord, 'eurecuso')) {
    const tokenPedido = interactivePlayCommand.match(/^\/eurecuso ([a-f0-9]{16})$/i)?.[1];
    if (tokenPedido) {
      await relacionamentoHandler.handleRespostaPedidoInterativa(
        sock, msg, jid, senderJid, 'reject', tokenPedido, relacionamentos, pedidosPendentes, contactNames
      );
    } else {
      await relacionamentoHandler.handleEuRecuso(sock, msg, jid, senderJid, pedidosPendentes, contactNames);
    }
    return true;
  }
  if (matchCmd(cmdWord, 'flores'))           { await relacionamentoHandler.handleFlores(sock, msg, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'doces'))            { await relacionamentoHandler.handleDoces(sock, msg, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'carta'))            { await relacionamentoHandler.handleCarta(sock, msg, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'mimo'))             { await relacionamentoHandler.handleMimo(sock, msg, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'beijo'))            { await relacionamentoHandler.handleBeijo(sock, msg, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'abraco') || matchCmd(cmdWord, 'abraço')) { await relacionamentoHandler.handleAbraco(sock, msg, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'anel'))             { await relacionamentoHandler.handleAnel(sock, msg, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'presente')) {
    await natalHandler.handlePresente(
      sock,
      msg,
      jid,
      senderJid,
      senderAlternateJids,
      author,
      getPrefix(jid),
      () => relacionamentoHandler.handlePresente(sock, msg, jid, author, senderJid, relacionamentos, caption),
    );
    return true;
  }
  if (matchCmd(cmdWord, 'jantar'))           { await relacionamentoHandler.handleJantar(sock, msg, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'cinematel') || matchCmd(cmdWord, 'cinema'))
    { await relacionamentoHandler.handleCinema(sock, msg, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'viajar'))           { await relacionamentoHandler.handleViajar(sock, msg, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'serenata'))         { await relacionamentoHandler.handleSerenata(sock, msg, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'declarar'))         { await relacionamentoHandler.handleDeclarar(sock, msg, content, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmdStart(cmd, 'ciumento'))        { await relacionamentoHandler.handleCiumento(sock, msg, jid, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'status'))
    { await relacionamentoHandler.handleStatus(sock, msg, jid, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'meupar'))           { await relacionamentoHandler.handleMeuPar(sock, msg, jid, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'xpdobro'))          { await relacionamentoHandler.handleXpDobro(sock, msg, jid, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'aniversario_casal') || matchCmd(cmdWord, 'aniversariocasal'))
    { await relacionamentoHandler.handleAniversarioCasal(sock, msg, jid, senderJid, relacionamentos); return true; }
  if (matchCmdStart(cmd, 'duelodecasais'))   { await relacionamentoHandler.handleDueloCasais(sock, msg, content, jid, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'rankcasais'))       { await relacionamentoHandler.handleRankCasais(sock, msg, jid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'surpresa'))
    { await relacionamentoHandler.handleSurpresa(sock, msg, jid, author, senderJid, relacionamentos); return true; }
  if (matchCmd(cmdWord, 'cuidarfilhos')) {
    await diversaoHandler.handleCuidarFilhosLegado(sock, msg, jid);
    return true;
  }
  if (matchCmd(cmdWord, 'adotarfilho')) { await diversaoHandler.handleAdotarFilho(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'tentarfilho'))  { await diversaoHandler.handleTentarFilho(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'filho'))        { await diversaoHandler.handleVerFilho(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'familia') || matchCmd(cmdWord, 'família')) {
    await diversaoHandler.handleFamilia(sock, msg, jid);
    return true;
  }
  if (matchCmdStart(cmd, 'alimentarfilho')) {
    await diversaoHandler.handleAlimentarFilho(sock, msg, jid, caption);
    return true;
  }
  if (matchCmdStart(cmd, 'dormirfilho')) {
    await diversaoHandler.handleDormirFilho(sock, msg, jid, caption);
    return true;
  }
  if (matchCmdStart(cmd, 'carinhofilho')) {
    await diversaoHandler.handleCarinhoFilho(sock, msg, jid, caption);
    return true;
  }
  if (matchCmdStart(cmd, 'brincarfilho')) {
    await diversaoHandler.handleBrincarFilho(sock, msg, jid, caption);
    return true;
  }
  if (matchCmdStart(cmd, 'remediofil')) {
    await diversaoHandler.handleRemedioFilho(sock, msg, jid, caption);
    return true;
  }
  if (matchCmd(cmdWord, 'renomearfilho') || matchCmdStart(cmd, 'renomearfilho ')) {
    const argsRenomear = caption.replace(/^[!.,\/]renomearfilho\s*/i, '');
    await diversaoHandler.handleRenomearFilho(sock, msg, jid, argsRenomear);
    return true;
  }

  // ── PINNED ──────────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'fixarinfo') || matchCmd(cmdWord, 'ajudafixar'))
    { await pinnedHandler.handleFixarInfo(sock, msg, jid); return true; }
  if (matchCmdStart(cmd, 'fixar'))
    { await pinnedHandler.handleFixar(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'desfixar'))
    { await pinnedHandler.handleDesfixar(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'pinned') || matchCmd(cmdWord, 'mensagemfixada'))
    { await pinnedHandler.handlePinned(sock, msg, jid); return true; }

  // ── ANIVERSÁRIOS ──────────────────────────────────────────────
  if (matchCmdStart(cmd, 'reganiversario'))
    { await aniversarioHandler.handleRegAniversario(sock, msg, jid, caption, author, senderJid); return true; }
  if (matchCmd(cmdWord, 'excluiraniversario'))
    { await aniversarioHandler.handleExcluirAniversario(sock, msg, jid, author, senderJid); return true; }
  if (matchCmd(cmdWord, 'meuaniversario'))
    { await aniversarioHandler.handleMeuAniversario(sock, msg, jid, author, senderJid); return true; }
  if (matchCmd(cmdWord, 'listaniversarios'))
    { await aniversarioHandler.handleListAniversarios(sock, msg, jid, contactNames); return true; }
  if (matchCmd(cmdWord, 'sistemaniversario')) {
    const isAdm = await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false);
    await aniversarioHandler.handleSistemaAniversario(sock, msg, jid, isAdm);
    return true;
  }

  return false;
};
