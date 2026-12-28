'use strict';

module.exports = async function dispatchMercadoTrabalhoCommands(context, {
  getPrefix,
  diversaoHandler,
  trabalhoHandler,
  pescaHandler,
  contactNames,
  matchCmd,
  matchCmdStart,
}) {
  const { sock, msg, jid, caption, cmdWord, cmd } = context;

  // ── MARKETPLACE ───────────────────────────────────────────────
  if (matchCmd(cmdWord, 'avenda') || matchCmdStart(cmd, 'avenda '))
    { await diversaoHandler.handleAvenda(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'buscaroferta') || matchCmd(cmdWord, 'buscaoferta') || matchCmdStart(cmd, 'buscaroferta ') || matchCmdStart(cmd, 'buscaoferta '))
    { await diversaoHandler.handleBuscarOferta(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'ofertar') || matchCmdStart(cmd, 'ofertar '))
    { await diversaoHandler.handleOfertar(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'buyoferta') || matchCmdStart(cmd, 'buyoferta '))
    { await diversaoHandler.handleBuy(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'cancelaroferta') || matchCmd(cmdWord, 'canceloferta') || matchCmdStart(cmd, 'cancelaroferta ') || matchCmdStart(cmd, 'canceloferta '))
    { await diversaoHandler.handleCancelarOferta(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'minhasofertas') || matchCmd(cmdWord, 'mesofertas'))
    { await diversaoHandler.handleMinhasOfertas(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'historicomarket') || matchCmd(cmdWord, 'mercadohistorico') || matchCmdStart(cmd, 'historicomarket ') || matchCmdStart(cmd, 'mercadohistorico '))
    { await diversaoHandler.handleHistoricoMarket(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'aceitarofferta') || matchCmd(cmdWord, 'aceitaroferta'))
    { await diversaoHandler.handleAceitarOfferta(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'menumarket') || matchCmd(cmdWord, 'menumercado'))
    { await diversaoHandler.handleMenuMarket(sock, msg, jid, getPrefix); return true; }

  // ── PESCA ─────────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'pescar') || matchCmd(cmdWord, 'pesca'))
    { await pescaHandler.handlePescar(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'varas') || matchCmd(cmdWord, 'lojavara') || matchCmd(cmdWord, 'varapesca'))
    { await pescaHandler.handleVaras(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'iscas') || matchCmd(cmdWord, 'lojaisca') || matchCmd(cmdWord, 'isca'))
    { await pescaHandler.handleIscas(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'buypesca') || matchCmdStart(cmd, 'buypesca '))
    { await pescaHandler.handleComprarPesca(sock, msg, jid, caption.replace(/^[!.,/]buypesca\s*/i, '')); return true; }
  if (matchCmd(cmdWord, 'inventariopesca') || matchCmd(cmdWord, 'invpesca') || matchCmd(cmdWord, 'minhapesca'))
    { await pescaHandler.handleInventarioPesca(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'sellpesca') || matchCmdStart(cmd, 'sellpesca '))
    { await pescaHandler.handleVenderPesca(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'givepesca') || matchCmdStart(cmd, 'givepesca '))
    { await pescaHandler.handleGivePesca(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'rankingpesca'))
    { await pescaHandler.handleRankingPesca(sock, msg, jid, contactNames); return true; }
  if (matchCmd(cmdWord, 'statspesca'))
    { await pescaHandler.handleStatsPesca(sock, msg, jid); return true; }

  // ── TICO CLT ───────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'bolsa') || matchCmdStart(cmd, 'bolsa '))
    { await trabalhoHandler.handleBolsaTico(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'empregos'))
    { await trabalhoHandler.handleEmpregos(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'candidatar') || matchCmdStart(cmd, 'candidatar '))
    { await trabalhoHandler.handleCandidatar(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'empresa') || matchCmdStart(cmd, 'empresa '))
    { await trabalhoHandler.handleEmpresa(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'vaga') || matchCmdStart(cmd, 'vaga '))
    { await trabalhoHandler.handleVaga(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'proporvaga') || matchCmdStart(cmd, 'proporvaga '))
    { await trabalhoHandler.handleProporVaga(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'cargos') || matchCmdStart(cmd, 'cargos '))
    { await trabalhoHandler.handleCargos(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'vagas') || matchCmd(cmdWord, 'propostas'))
    { await trabalhoHandler.handlePropostas(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'aceitarproposta') || matchCmdStart(cmd, 'aceitarproposta '))
    { await trabalhoHandler.handleAceitarProposta(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'recusarproposta') || matchCmdStart(cmd, 'recusarproposta '))
    { await trabalhoHandler.handleRecusarProposta(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'demitirfuncionario') || matchCmdStart(cmd, 'demitirfuncionario '))
    { await trabalhoHandler.handleDemitirFuncionario(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'ferias') || matchCmdStart(cmd, 'ferias '))
    { await trabalhoHandler.handleFerias(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'ben') || matchCmd(cmdWord, 'beneficios'))
    { await trabalhoHandler.handleBeneficios(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'folha') || matchCmd(cmdWord, 'holerite'))
    { await trabalhoHandler.handleFolha(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'work') || matchCmd(cmdWord, 'trabalhar'))
    { await trabalhoHandler.handleWork(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'contrato') || matchCmd(cmdWord, 'emprego') || matchCmd(cmdWord, 'meuemprego'))
    { await trabalhoHandler.handleMeuContrato(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'procuraremprego') || matchCmd(cmdWord, 'buscaemprego') || matchCmdStart(cmd, 'procuraremprego '))
    { await trabalhoHandler.handleProcurarEmprego(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'promocao') || matchCmd(cmdWord, 'promcao'))
    { await trabalhoHandler.handlePromocao(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'demissao') || matchCmd(cmdWord, 'demitir') || matchCmd(cmdWord, 'pedirdemissao'))
    { await trabalhoHandler.handlePedirDemissao(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'clt') || matchCmd(cmdWord, 'menuwork') || matchCmd(cmdWord, 'menuemprego'))
    { await trabalhoHandler.handleMenuWork(sock, msg, jid, getPrefix); return true; }

  // ── ROUBO ─────────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'menuroubar'))   { await diversaoHandler.handleMenuRoubo(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'menusec'))      { await diversaoHandler.handleMenuSec(sock, msg, jid, getPrefix);   return true; }
  if (matchCmd(cmdWord, 'buyroubo'))     { await diversaoHandler.handleComprarRoubo(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'buysec'))       { await diversaoHandler.handleComprarSec(sock, msg, jid, caption);   return true; }
  if (matchCmd(cmdWord, 'equiparroubo')) { await diversaoHandler.handleEquiparRoubo(sock, msg, jid, caption); return true; }
  if (matchCmd(cmdWord, 'equiparsec'))   { await diversaoHandler.handleEquiparSec(sock, msg, jid, caption);   return true; }
  if (matchCmd(cmdWord, 'meiosec'))      { await diversaoHandler.handleMeioSec(sock, msg, jid);               return true; }
  if (matchCmd(cmdWord, 'roubar'))       { await diversaoHandler.handleRoubar(sock, msg, jid, caption);       return true; }
  if (matchCmd(cmdWord, 'roubarbanco'))  { await diversaoHandler.handleRoubarBanco(sock, msg, jid);           return true; }
  if (matchCmd(cmdWord, 'invroubo'))     { await diversaoHandler.handleInvRoubo(sock, msg, jid);              return true; }
  if (matchCmd(cmdWord, 'invsec'))       { await diversaoHandler.handleInvSec(sock, msg, jid);                return true; }
  if (matchCmd(cmdWord, 'policia'))      { await diversaoHandler.handlePolicia(sock, msg, jid);               return true; }

  return false;
};
