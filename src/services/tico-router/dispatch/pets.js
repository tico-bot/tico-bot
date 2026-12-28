'use strict';

module.exports = async function dispatchPetsCommands(context, {
  extractPrefixArgs,
  getPrefix,
  resolveMessageIdentity,
  diversaoHandler,
  grupoHandler,
  contactNames,
  matchCmd,
  matchCmdStart,
}) {
  const {
    sock,
    msg,
    jid,
    caption,
    isGroup,
    senderJid,
    senderAlternateJids,
    cmdWord,
    cmd,
    modoInterfaceAtual,
  } = context;

  // ── TICO CREATURES — consultas isoladas e somente de leitura ──
  if (matchCmd(cmdWord, 'bestiario') || matchCmd(cmdWord, 'dex')) {
    await diversaoHandler.handleBestiario(
      sock, msg, jid, extractPrefixArgs(caption, cmdWord, jid), getPrefix(jid)
    );
    return true;
  }
  if (matchCmd(cmdWord, 'criaturas')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleListarCriaturas(
      sock, msg, jid, extractPrefixArgs(caption, 'criaturas', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'criatura') || matchCmd(cmdWord, 'ver')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleVerCriatura(
      sock, msg, jid, extractPrefixArgs(caption, cmdWord, jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }

  // ── PETS ──────────────────────────────────────────────────────
  // TICO CREATURES — exploração, encontros e sintonia persistente.
  // !explorar continua reservado ao comando legado de garimpo/mineração.
  if (matchCmd(cmdWord, 'terralume') || matchCmd(cmdWord, 'encontro')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleVerEncontro(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'sintonizar')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleSintonizar(
      sock, msg, jid, extractPrefixArgs(caption, 'sintonizar', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'expedicao')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    const autorizado = isGroup && senderJid
      ? await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false)
      : false;
    await diversaoHandler.handleCriarExpedicao(
      sock, msg, jid, getPrefix(jid),
      { identityContext: identidadeExplorador, autorizado }
    );
    return true;
  }
  // TICO CREATURES — progressão, treino e distribuição de atributos.
  if (matchCmd(cmdWord, 'treinocriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleIniciarTreinoCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'treinocriatura', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'resgatartreinocriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleResgatarTreinoCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'resgatartreinocriatura', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'distribuirpontoscriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleDistribuirPontosCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'distribuirpontoscriatura', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'progressocriatura') || matchCmd(cmdWord, 'progresso')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleProgressoCriatura(
      sock, msg, jid, extractPrefixArgs(caption, cmdWord, jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'atributos')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleDistribuirPontosCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'atributos', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'treino')) {
    const argumentosTreino = extractPrefixArgs(caption, 'treino', jid).trim();
    const pedidoResgate = argumentosTreino.match(/^(\d{1,5})\s+resgatar$/iu);
    const identidadeExplorador = await resolveMessageIdentity(msg);
    if (pedidoResgate) {
      await diversaoHandler.handleResgatarTreinoCriatura(
        sock, msg, jid, pedidoResgate[1], getPrefix(jid),
        { identityContext: identidadeExplorador }
      );
    } else {
      await diversaoHandler.handleIniciarTreinoCriatura(
        sock, msg, jid, argumentosTreino, getPrefix(jid),
        { identityContext: identidadeExplorador }
      );
    }
    return true;
  }
  if (matchCmd(cmdWord, 'equipe')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleEquipeCriaturas(
      sock, msg, jid, extractPrefixArgs(caption, 'equipe', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'companheiro')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleCompanheiroCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'companheiro', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'tecnicas')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleTecnicasCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'tecnicas', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  // TICO CREATURES — batalha PvP persistente (sem interferir no duelo legado).
  if (matchCmd(cmdWord, 'desafiocriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleDesafiarCriatura(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'aceitarbatalha')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleAceitarBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'aceitarbatalha', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'recusarbatalha')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleRecusarBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'recusarbatalha', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'batalha')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleConsultarBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'batalha', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'tecnica')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleTecnicaBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'tecnica', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'guardar')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleGuardarBatalhaCriatura(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'trocarcriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleTrocarBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'trocarcriatura', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'desistirbatalha')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleDesistirBatalhaCriatura(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'historicojogos')) {
    const identidadeExplorador = await resolveMessageIdentity(msg);
    await diversaoHandler.handleHistoricoBatalhaCriatura(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'capturapet') || matchCmd(cmdWord, 'capturar'))
    { await diversaoHandler.handleCapturarPet(sock, msg, jid, caption, { modoInterface: modoInterfaceAtual }); return true; }
  if (matchCmd(cmdWord, 'alimentar') || matchCmd(cmdWord, 'alimentarpet'))
    { await diversaoHandler.handleAlimentarPet(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'brincar'))
    { await diversaoHandler.handleBrincarPet(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'curar') || matchCmd(cmdWord, 'curarpet'))
    { await diversaoHandler.handleCurarPet(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'pet') && /\s+(on|off|status|spawn)\s*$/i.test(cmd))
    { await diversaoHandler.handlePetToggle(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'statuspet') || matchCmd(cmdWord, 'pet'))
    { await diversaoHandler.handleStatusPet(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'petrank') || matchCmd(cmdWord, 'rankpet'))
    { await diversaoHandler.handlePetRank(sock, msg, jid, contactNames); return true; }
  if (matchCmd(cmdWord, 'colecaopet') || matchCmd(cmdWord, 'pets'))
    { await diversaoHandler.handlePets(sock, msg, jid, caption, { modoInterface: modoInterfaceAtual }); return true; }
  if (matchCmd(cmdWord, 'catalogopet') || matchCmd(cmdWord, 'personagens'))
    { await diversaoHandler.handleCatalogoPersonagens(sock, msg, jid, caption); return true; }
  if (matchCmdStart(cmd, 'ativarpet ') || matchCmd(cmdWord, 'ativarpet') || matchCmdStart(cmd, 'petselecionar ') || matchCmd(cmdWord, 'petselecionar'))
    { await diversaoHandler.handleSelecionarPet(sock, msg, jid, caption); return true; }
  if (matchCmdStart(cmd, 'verpet ') || matchCmd(cmdWord, 'verpet'))
    { await diversaoHandler.handleVerPetColecao(sock, msg, jid, caption); return true; }
  if (matchCmdStart(cmd, 'buscarpet ') || matchCmd(cmdWord, 'buscarpet'))
    { await diversaoHandler.handleBuscarPetColecao(sock, msg, jid, caption); return true; }
  if (matchCmdStart(cmd, 'enviartreino ') || matchCmd(cmdWord, 'enviartreino'))
    { await diversaoHandler.handleIniciarTreinoPet(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'treinoativo'))
    { await diversaoHandler.handleStatusTreinoPet(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'resgatartreino'))
    { await diversaoHandler.handleColetarTreinoPet(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'banhar'))
    { await diversaoHandler.handleBanharPet(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'vacinar'))
    { await diversaoHandler.handleVacinarPet(sock, msg, jid); return true; }
  if (matchCmdStart(cmd, 'equiparpet ') || matchCmd(cmdWord, 'equiparpet'))
    { await diversaoHandler.handleEquiparPet(sock, msg, jid, caption); return true; }
  if (matchCmdStart(cmd, 'desequiparpet ') || matchCmd(cmdWord, 'desequiparpet'))
    { await diversaoHandler.handleDesequiparPet(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'passear'))
    { await diversaoHandler.handlePassearPet(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'treinar'))
    { await diversaoHandler.handleTreinarPet(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'visitarpet'))
    { await diversaoHandler.handleVisitarPet(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'desafiapet') || matchCmd(cmdWord, 'duelopet'))
    { await diversaoHandler.handleDueloPet(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'corridapet'))
    { await diversaoHandler.handleCorridaPet(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'abrigo') || matchCmd(cmdWord, 'shelter'))
    { await diversaoHandler.handleAbrigo(sock, msg, jid, caption); return true; }
  if (matchCmdStart(cmd, 'renomearpet ') || matchCmd(cmdWord, 'renomearpet') ||
      matchCmdStart(cmd, 'nomearpet ')   || matchCmd(cmdWord, 'nomearpet'))
    { await diversaoHandler.handleRenomearPet(sock, msg, jid, caption); return true; }

  return false;
};
