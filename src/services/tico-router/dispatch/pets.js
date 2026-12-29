'use strict';
const {petsLegadoAtivo,comandoPetLegado,mensagemPetLegado,itemPetLegado}=require('../../../config/tico-creatures/legado');

async function dispatchPetsCommands(context, {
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

  const leagueCommand=['ligacriaturas','rankcriaturas','minhaliga','temporadacriaturas','conquistascriatura','titulocriatura'].find((name) => matchCmd(cmdWord, name));
  if(leagueCommand){
    const identityContext=await resolveMessageIdentity(msg,{strict:true});
    await require('../../../handlers/diversao/tico-creatures/ligas').handleLigaCriaturas(sock,msg,jid,leagueCommand,extractPrefixArgs(caption,leagueCommand,jid),{identityContext});
    return true;
  }
  const commerceCommand = ['mercadocriaturas', 'anunciarcriatura', 'comprarcriatura', 'cancelaranunciocriatura',
    'meusanuncioscriatura', 'ofertacriatura', 'proportrocacriatura', 'doarcriatura', 'aceitartrocacriatura',
    'recusartrocacriatura', 'aceitardoacaocriatura', 'recusardoacaocriatura'].find((name) => matchCmd(cmdWord, name));
  if (commerceCommand) {
    const identityContext = await resolveMessageIdentity(msg, { strict: true });
    await require('../../../handlers/diversao/tico-creatures/comercio').handleComercioCriatura(
      sock, msg, jid, commerceCommand, extractPrefixArgs(caption, commerceCommand, jid), { identityContext });
    return true;
  }

  // ── TICO CREATURES — consultas isoladas e somente de leitura ──
  if (matchCmd(cmdWord, 'bestiario') || matchCmd(cmdWord, 'dex')) {
    await diversaoHandler.handleBestiario(
      sock, msg, jid, extractPrefixArgs(caption, cmdWord, jid), getPrefix(jid)
    );
    return true;
  }
  if (matchCmd(cmdWord, 'criaturas')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleListarCriaturas(
      sock, msg, jid, extractPrefixArgs(caption, 'criaturas', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'criatura') || matchCmd(cmdWord, 'ver')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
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
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleVerEncontro(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'sintonizar')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleSintonizar(
      sock, msg, jid, extractPrefixArgs(caption, 'sintonizar', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord,'regioescriatura')) {
    await diversaoHandler.handleRegioesCriatura(sock,jid,msg);
    return true;
  }
  const recursoCriatura = matchCmd(cmdWord,'kitcriatura') ? ['kitcriatura','kit'] :
    matchCmd(cmdWord,'incubarcriatura') ? ['incubarcriatura','incubar'] :
    matchCmd(cmdWord,'incubadoracriatura') ? ['incubadoracriatura','status'] :
    matchCmd(cmdWord,'chocarcriatura') ? ['chocarcriatura','chocar'] : null;
  if(recursoCriatura) {
    const identidadeExplorador=await resolveMessageIdentity(msg,{strict:true});
    await diversaoHandler.handleRecursosCriatura(sock,msg,jid,recursoCriatura[1],extractPrefixArgs(caption,recursoCriatura[0],jid),{identityContext:identidadeExplorador});
    return true;
  }
  if (matchCmd(cmdWord, 'expedicao')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    const autorizado = isGroup && senderJid
      ? await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => false)
      : false;
    await diversaoHandler.handleCriarExpedicao(
      sock, msg, jid, getPrefix(jid),
      { identityContext: identidadeExplorador, autorizado, argumento: extractPrefixArgs(caption,"expedicao",jid) }
    );
    return true;
  }
  const economiaCriatura=matchCmd(cmdWord,'lojacriatura')?['lojacriatura','shop']:
    matchCmd(cmdWord,'inventariocriatura')?['inventariocriatura','inventory']:
    matchCmd(cmdWord,'compraritemcriatura')?['compraritemcriatura','buy']:
    matchCmd(cmdWord,'usaritemcriatura')?['usaritemcriatura','use']:
    matchCmd(cmdWord,'expedicaocriatura')?['expedicaocriatura','expedition']:null;
  if(economiaCriatura){
    const identidade=await resolveMessageIdentity(msg,{strict:true});
    await diversaoHandler.handleEconomiaCriatura(sock,msg,jid,economiaCriatura[1],extractPrefixArgs(caption,economiaCriatura[0],jid),{identityContext:identidade});
    return true;
  }
  // TICO CREATURES — progressão, treino e distribuição de atributos.
  const desenvolvimentoCriatura=matchCmd(cmdWord,'cuidarcriatura')?['cuidarcriatura','care']:
    matchCmd(cmdWord,'apelidocriatura')?['apelidocriatura','nickname']:
    matchCmd(cmdWord,'tutorcriatura')?['tutorcriatura','tutor']:
    matchCmd(cmdWord,'evoluircriatura')?['evoluircriatura','evolve']:null;
  if(desenvolvimentoCriatura){
    const identidade=await resolveMessageIdentity(msg,{strict:true});
    await diversaoHandler.handleDesenvolvimentoCriatura(sock,msg,jid,desenvolvimentoCriatura[1],extractPrefixArgs(caption,desenvolvimentoCriatura[0],jid),{identityContext:identidade});
    return true;
  }
  if (matchCmd(cmdWord, 'treinocriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleIniciarTreinoCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'treinocriatura', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'resgatartreinocriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleResgatarTreinoCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'resgatartreinocriatura', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'distribuirpontoscriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleDistribuirPontosCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'distribuirpontoscriatura', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'progressocriatura') || matchCmd(cmdWord, 'progresso')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleProgressoCriatura(
      sock, msg, jid, extractPrefixArgs(caption, cmdWord, jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'atributos')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleDistribuirPontosCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'atributos', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'treino')) {
    const argumentosTreino = extractPrefixArgs(caption, 'treino', jid).trim();
    const pedidoResgate = argumentosTreino.match(/^(\d{1,5})\s+resgatar$/iu);
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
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
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleEquipeCriaturas(
      sock, msg, jid, extractPrefixArgs(caption, 'equipe', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'companheiro')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleCompanheiroCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'companheiro', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'tecnicas')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleTecnicasCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'tecnicas', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  // TICO CREATURES — batalha PvP persistente (sem interferir no duelo legado).
  if (matchCmd(cmdWord, 'chefecriatura')) {
    const identidadeExplorador=await resolveMessageIdentity(msg,{strict:true});
    await diversaoHandler.handleChefeCriatura(sock,msg,jid,extractPrefixArgs(caption,'chefecriatura',jid),getPrefix(jid),{identityContext:identidadeExplorador});
    return true;
  }
  if (matchCmd(cmdWord, 'desafiocriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleDesafiarCriatura(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'aceitarbatalha')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleAceitarBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'aceitarbatalha', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'recusarbatalha')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleRecusarBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'recusarbatalha', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'batalha')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleConsultarBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'batalha', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'tecnica')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleTecnicaBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'tecnica', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'guardar')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleGuardarBatalhaCriatura(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'trocarcriatura')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleTrocarBatalhaCriatura(
      sock, msg, jid, extractPrefixArgs(caption, 'trocarcriatura', jid), getPrefix(jid),
      { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'desistirbatalha')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleDesistirBatalhaCriatura(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return true;
  }
  if (matchCmd(cmdWord, 'historicojogos')) {
    const identidadeExplorador = await resolveMessageIdentity(msg, { strict: true });
    await diversaoHandler.handleHistoricoBatalhaCriatura(
      sock, msg, jid, getPrefix(jid), { identityContext: identidadeExplorador }
    );
    return true;
  }
  if(matchCmd(cmdWord,'acervocriatura')){
    const identityContext=await resolveMessageIdentity(msg,{strict:true});
    await require('../../../handlers/diversao/tico-creatures/acervo').handleAcervoCriatura(sock,msg,jid,extractPrefixArgs(caption,'acervocriatura',jid),{identityContext});return true;
  }
  if(!petsLegadoAtivo()&&comandoPetLegado(cmdWord)){await sock.sendMessage(jid,{text:mensagemPetLegado(cmdWord)},{quoted:msg});return true;}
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
}

module.exports=async function dispatchPetsWithMetrics(context,deps){
  if(process.env.TICO_CREATURES_METRICS_ENABLED!=='true')return dispatchPetsCommands(context,deps);
  const {telemetry,isCreatureCommand}=require('../../../utils/games/tico-creatures/telemetria');
  if(!isCreatureCommand(context.cmdWord))return dispatchPetsCommands(context,deps);
  return telemetry.run(context,ctx=>dispatchPetsCommands(ctx,deps));
};
