'use strict';

module.exports = async function dispatchDiversaoCommands(context, { getPrefix, diversaoHandler, contactNames, matchCmd, matchCmdStart }) {
  const { sock, msg, jid, content, caption, senderJid, author, cmdWord, cmd } = context;
  for (const [name, kind] of Object.entries(require('../../../config/tico-community-games').COMMAND_GAMES)) {
    if (matchCmd(cmdWord, name)) { await require('../../../handlers/diversao/community-games').handleCommunityGame(sock,msg,jid,senderJid,kind,caption,getPrefix(jid),{modoInterface:context.modoInterfaceAtual}); return true; }
  }

  // ── JOGOS EXTRAS ──────────────────────────────────────────────
  if (matchCmd(cmdWord, 'forca'))     { await diversaoHandler.handleForca(sock, msg, jid, caption, getPrefix); return true; }
  if (matchCmd(cmdWord, 'letra'))     { await diversaoHandler.handleLetra(sock, msg, jid, caption, getPrefix); return true; }
  if (matchCmd(cmdWord, 'chutar'))    { await diversaoHandler.handleChutar(sock, msg, jid, caption, getPrefix); return true; }
  if (matchCmd(cmdWord, 'adivinha'))  { await diversaoHandler.handleAdivinha(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'palpite'))   { await diversaoHandler.handlePalpite(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'velha'))     { await diversaoHandler.handleVelha(sock, msg, content, jid, caption, getPrefix); return true; }
  if (matchCmd(cmdWord, 'jogar'))     { await diversaoHandler.handleJogar(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'contas'))    { await diversaoHandler.handleContas(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'resp'))      { await diversaoHandler.handleResp(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'charada') || matchCmd(cmdWord, 'charadas')) { await diversaoHandler.handleCharada(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'termo'))     { await diversaoHandler.handleTermo(sock, msg, jid, caption, getPrefix); return true; }
  if (matchCmd(cmdWord, 'tentar'))    { await diversaoHandler.handleTentar(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'batata'))    { await diversaoHandler.handleBatata(sock, msg, jid, caption, getPrefix); return true; }
  if (matchCmd(cmdWord, 'passar'))    { await diversaoHandler.handlePassar(sock, msg, content, jid); return true; }
  if (matchCmd(cmdWord, 'duelo'))     { await diversaoHandler.handleDuelo(sock, msg, content, jid); return true; }

  // ── MINI-JOGOS NOVOS ──────────────────────────────────────────
  if (matchCmdStart(cmd, 'sorte'))          { await diversaoHandler.handleMiniGame(sock, msg, jid, 'sorte', author, caption); return true; }
  if (matchCmdStart(cmd, 'mimica'))         { await diversaoHandler.handleMiniGame(sock, msg, jid, 'mimica', author, caption); return true; }
  if (matchCmdStart(cmd, 'animal'))         { await diversaoHandler.handleMiniGame(sock, msg, jid, 'animal', author, caption); return true; }
  if (matchCmdStart(cmd, 'superpoder'))     { await diversaoHandler.handleMiniGame(sock, msg, jid, 'superpoder', author, caption); return true; }
  if (matchCmdStart(cmd, 'vilao'))          { await diversaoHandler.handleMiniGame(sock, msg, jid, 'vilao', author, caption); return true; }
  if (matchCmdStart(cmd, 'heroi'))          { await diversaoHandler.handleMiniGame(sock, msg, jid, 'heroi', author, caption); return true; }
  if (matchCmdStart(cmd, 'previsao'))       { await diversaoHandler.handleMiniGame(sock, msg, jid, 'previsao', author, caption); return true; }
  if (matchCmdStart(cmd, 'segredo'))        { await diversaoHandler.handleMiniGame(sock, msg, jid, 'segredo', author, caption); return true; }
  if (matchCmdStart(cmd, 'detetive'))       { await diversaoHandler.handleMiniGame(sock, msg, jid, 'detetive', author, caption); return true; }
  if (matchCmdStart(cmd, 'sobrevivencia'))  { await diversaoHandler.handleMiniGame(sock, msg, jid, 'sobrevivencia', author, caption); return true; }
  if (matchCmdStart(cmd, 'campeonatozoeira')) { await diversaoHandler.handleMiniGame(sock, msg, jid, 'campeonato', author, caption); return true; }
  if (matchCmdStart(cmd, 'dilema'))         { await diversaoHandler.handleMiniGame(sock, msg, jid, 'dilema', author, caption); return true; }
  if (matchCmdStart(cmd, 'palavra'))        { await diversaoHandler.handleMiniGame(sock, msg, jid, 'palavra', author, caption); return true; }
  if (matchCmdStart(cmd, 'memoria'))        { await diversaoHandler.handleMiniGame(sock, msg, jid, 'memoria', author, caption); return true; }
  if (matchCmdStart(cmd, 'numero'))         { await diversaoHandler.handleNumero(sock, msg, jid, caption, getPrefix, author); return true; }

  // ── DIVERSÃO ──────────────────────────────────────────────────
  if (matchCmdStart(cmd, 'tapa'))          { await diversaoHandler.handleTapa(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'matar'))         { await diversaoHandler.handleMatar(sock, msg, content, jid, author); return true; }
  if (matchCmdStart(cmd, 'gay'))           { await diversaoHandler.handleGay(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'hetero') || matchCmdStart(cmd, 'hétero')) { await diversaoHandler.handleHetero(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'sexo'))          { await diversaoHandler.handleSexo(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'lesbica'))       { await diversaoHandler.handleLesbica(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'aura'))          { await diversaoHandler.handleAura(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'podre'))         { await diversaoHandler.handlePodre(sock, msg, jid, author, content, contactNames); return true; }
  if (matchCmdStart(cmd, 'frango'))        { await diversaoHandler.handleFrango(sock, msg, jid, author, content, contactNames); return true; }
  if (matchCmdStart(cmd, 'dado'))          { await diversaoHandler.handleDado(sock, msg, jid, caption); return true; }
  if (matchCmdStart(cmd, '8ball'))         { await diversaoHandler.handle8ball(sock, msg, jid, caption); return true; }
  if (matchCmdStart(cmd, 'ship'))          { await diversaoHandler.handleShip(sock, msg, content, jid, contactNames); return true; }
  if (matchCmdStart(cmd, 'compatibilidade')) { await diversaoHandler.handleCompatibilidade(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'rolar'))         { await diversaoHandler.handleRolar(sock, msg, content, jid, author); return true; }
  if (matchCmdStart(cmd, 'xingar'))        { await diversaoHandler.handleXingar(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'elogio'))        { await diversaoHandler.handleElogio(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'crush'))         { await diversaoHandler.handleCrush(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'cantada'))       { await diversaoHandler.handleCantada(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'safadeza'))      { await diversaoHandler.handleSafadeza(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'trans'))         { await diversaoHandler.handleTrans(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'corno'))         { await diversaoHandler.handleCorno(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'gado'))          { await diversaoHandler.handleGado(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'peitudo'))       { await diversaoHandler.handlePeitudo(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'pauzudo'))       { await diversaoHandler.handlePauzudo(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'bundudo'))       { await diversaoHandler.handleBundudo(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'gordo'))         { await diversaoHandler.handleGordo(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'cuzudo'))        { await diversaoHandler.handleCuzudo(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'bucetudo'))      { await diversaoHandler.handleBucetudo(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'tiro'))          { await diversaoHandler.handleTiro(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'morte'))         { await diversaoHandler.handleMorte(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmd(cmdWord, 'roletarussa'))    { await diversaoHandler.handleRoletaRussa(sock, msg, content, jid, author); return true; }
  if (matchCmd(cmdWord, 'roletarussa2'))   { await diversaoHandler.handleRoletaRussa2(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmd(cmdWord, 'roletarussa3'))   { await diversaoHandler.handleRoletaRussa3(sock, msg, jid, author, senderJid); return true; }
  if (matchCmdStart(cmd, 'baterfalta'))    { await diversaoHandler.handleBaterFalta(sock, msg, content, jid, author, contactNames); return true; }
  if (matchCmdStart(cmd, 'falta'))         { await diversaoHandler.handleFalta(sock, msg, content, jid); return true; }
  if (matchCmdStart(cmd, 'eununca'))       { await diversaoHandler.handleEuNunca(sock, msg, content, jid); return true; }
  if (matchCmdStart(cmd, 'anagrama'))      { await diversaoHandler.handleAnagrama(sock, msg, jid, author, senderJid, caption.replace(/^[!.,\/]anagrama\s*/i, '').trim()); return true; }
  if (matchCmdStart(cmd, 'ppt'))           { await diversaoHandler.handlePpt(sock, msg, jid, caption.replace(/^[!.,\/]ppt\s*/i, '').trim()); return true; }
  if (matchCmdStart(cmd, 'verdadeoudesafio')) { await diversaoHandler.handleVerdadeOuDesafio(sock, msg, jid); return true; }
  if (matchCmdStart(cmd, 'confissao'))     { await diversaoHandler.handleConfissao(sock, msg, jid); return true; }
  if (matchCmdStart(cmd, 'julgamento'))    { await diversaoHandler.handleJulgamento(sock, msg, jid, author, content, contactNames); return true; }
  if (matchCmdStart(cmd, 'maldizer'))      { await diversaoHandler.handleMaldizer(sock, msg, jid, author, content, contactNames); return true; }
  if (matchCmdStart(cmd, 'fortuna'))       { await diversaoHandler.handleFortuna(sock, msg, jid, author, content, contactNames); return true; }

  return false;
};
