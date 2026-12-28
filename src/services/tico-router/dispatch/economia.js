'use strict';

module.exports = async function dispatchEconomiaCommands(context, {
  getPrefix,
  diversaoHandler,
  handleRankGold,
  handleGive,
  handleEmprestimo,
  handlePayEmprestimo,
  handleDivida,
  contactNames,
  matchCmd,
  matchCmdStart,
}) {
  const { sock, msg, jid, caption, senderJid, cmdWord, cmd, interfaceOptions } = context;

  // ── ECONOMIA ──────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'prata') || matchCmd(cmdWord, 'reais') || matchCmd(cmdWord, 'real') || matchCmd(cmdWord, 'gold'))
    { await diversaoHandler.handleGold(sock, msg, jid, getPrefix, contactNames); return true; }
  if (matchCmd(cmdWord, 'lojasementes')) {
    const argumentosLojaSementes = caption.trim().split(/\s+/u).slice(1).join(' ');
    await diversaoHandler.handleLojaSementes(
      sock, msg, jid, getPrefix(jid), argumentosLojaSementes
    );
    return true;
  }
  if (matchCmd(cmdWord, 'fazenda')) {
    await diversaoHandler.handleFazenda(sock, msg, jid, getPrefix(jid));
    return true;
  }
  if (matchCmd(cmdWord, 'invfazenda')) {
    await diversaoHandler.handleInvFazenda(sock, msg, jid, getPrefix(jid));
    return true;
  }
  if (matchCmd(cmdWord, 'plantar') || matchCmdStart(cmd, 'plantar ')) {
    const argumentosPlantio = caption.trim().split(/\s+/u).slice(1).join(' ');
    await diversaoHandler.handlePlantar(sock, msg, jid, argumentosPlantio, getPrefix(jid));
    return true;
  }
  if (matchCmd(cmdWord, 'colher')) {
    await diversaoHandler.handleColher(sock, msg, jid, getPrefix(jid));
    return true;
  }
  if (matchCmd(cmdWord, 'ticoloja-categoria')) {
    const [, categoria, paginaRaw] = caption.trim().split(/\s+/);
    await diversaoHandler.handleLojaCategoria(
      sock, msg, jid, categoria, Number(paginaRaw) || 1, getPrefix, interfaceOptions
    );
    return true;
  }
  if (matchCmd(cmdWord, 'ticoloja-item')) {
    await diversaoHandler.handleSelecionarItemLoja(
      sock, msg, jid, caption.trim().split(/\s+/).slice(1)[0], interfaceOptions
    );
    return true;
  }
  if (matchCmd(cmdWord, 'ticoloja-confirm')) {
    await diversaoHandler.handleConfirmarCompraInterativa(
      sock, msg, jid, caption.trim().split(/\s+/).slice(1)[0], interfaceOptions
    );
    return true;
  }
  if (matchCmd(cmdWord, 'ticoloja-cancel')) {
    await diversaoHandler.handleCancelarCompraInterativa(
      sock, msg, jid, caption.trim().split(/\s+/).slice(1)[0], interfaceOptions
    );
    return true;
  }
  if (matchCmd(cmdWord, 'loja'))
    { await diversaoHandler.handleLoja(sock, msg, jid, getPrefix, interfaceOptions); return true; }
  if (matchCmd(cmdWord, 'lojafood'))
    { await diversaoHandler.handleLojaFood(sock, msg, jid, getPrefix, interfaceOptions); return true; }
  if (matchCmd(cmdWord, 'lojapet'))
    { await diversaoHandler.handleLojaPet(sock, msg, jid, getPrefix, interfaceOptions); return true; }
  if (matchCmd(cmdWord, 'lojafamilia'))
    { await diversaoHandler.handleLojaFamilia(sock, msg, jid, getPrefix, interfaceOptions); return true; }
  if (matchCmd(cmdWord, 'lojatec'))
    { await diversaoHandler.handleLojaTec(sock, msg, jid, getPrefix, interfaceOptions); return true; }
  if (matchCmd(cmdWord, 'lojacasal'))
    { await diversaoHandler.handleLojaCasal(sock, msg, jid, getPrefix, interfaceOptions); return true; }
  if (matchCmdStart(cmd, 'buy ') || matchCmd(cmdWord, 'buy'))
    { await diversaoHandler.handleComprar(sock, msg, jid, caption); return true; }
  if (matchCmdStart(cmd, 'give ') || matchCmd(cmdWord, 'give'))
    { await handleGive(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'vender') || matchCmdStart(cmd, 'vender '))
    { await diversaoHandler.handleVender(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'inventario') || matchCmd(cmdWord, 'inv'))
    { await diversaoHandler.handleInventario(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'pixmulti') || matchCmd(cmdWord, 'pixtodos') || matchCmdStart(cmd, 'pixmulti ') || matchCmdStart(cmd, 'pixtodos '))
    { await diversaoHandler.handlePixMulti(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'doarprata') || matchCmd(cmdWord, 'pixdoar') || matchCmdStart(cmd, 'doarprata ') || matchCmdStart(cmd, 'pixdoar '))
    { await diversaoHandler.handlePixDoar(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'pix') || matchCmd(cmdWord, 'transferir') || matchCmdStart(cmd, 'pix ') || matchCmdStart(cmd, 'transferir '))
    { await diversaoHandler.handlePix(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'apostar') || matchCmdStart(cmd, 'apostar '))
  { await diversaoHandler.handleApostar(sock, msg, jid, senderJid, caption); return true; }
  if (matchCmd(cmdWord, 'slots') || matchCmdStart(cmd, 'slots '))
    { await diversaoHandler.handleSlots(sock, msg, jid, senderJid, caption); return true; }
  if (matchCmd(cmdWord, 'corrida') || matchCmdStart(cmd, 'corrida '))
    { await diversaoHandler.handleCorrida(sock, msg, jid, senderJid, caption); return true; }
  if (matchCmd(cmdWord, 'extrato'))
    { await diversaoHandler.handleExtrato(sock, msg, jid, contactNames); return true; }
  if (matchCmd(cmdWord, 'rankprata') || matchCmd(cmdWord, 'rankgold'))
    { await handleRankGold(sock, msg, jid, contactNames); return true; }
  if (matchCmd(cmdWord, 'garimpar') || matchCmd(cmdWord, 'minerar') || matchCmd(cmdWord, 'explorar') || matchCmd(cmdWord, 'pesquisar'))
    {
      const tituloResultado = matchCmd(cmdWord, 'minerar') ? '⛏️ GARIMPAR ⛏️' : undefined;
      await diversaoHandler.handleGarimpar(sock, msg, jid, getPrefix, { tituloResultado });
      return true;
    }
  if (matchCmd(cmdWord, 'minerios') || matchCmd(cmdWord, 'minérios') || matchCmd(cmdWord, 'catalogominerios'))
    { await diversaoHandler.handleMinerios(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'emprestimo') || matchCmdStart(cmd, 'emprestimo '))
    { await handleEmprestimo(sock, msg, jid, caption); return true; }
  if (matchCmdStart(cmd, 'pay emprestimo'))
    { await handlePayEmprestimo(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'divida'))
    { await handleDivida(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'banco') || matchCmdStart(cmd, 'banco '))
    { await diversaoHandler.handleBanco(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'historicobanco'))
    { await diversaoHandler.handleHistoricoBanco(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'resgatar'))
    { await diversaoHandler.handleResgatar(sock, msg, jid); return true; }

  // ── MISSÕES ───────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'missao') || matchCmd(cmdWord, 'missoes'))
    { await diversaoHandler.handleMissao(sock, msg, jid, caption, getPrefix); return true; }

  return false;
};
