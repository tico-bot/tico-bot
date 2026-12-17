'use strict';

const {
  handleBan,
  handleMute,
  handleMutados,
  handleDesmute,
  handlePromoverRebaixar,
  handleReportar,
  handleRemoverReporte,
  handleApagarMsg,
  handleLimparWarns,
} = require('./moderacao');

const {
  handleAntiLink,
  handleContentFilter,
  CONTENT_FILTER_COMMANDS,
  handleAntiLinkGp,
  handleAutoSticker,
  handleSlowMode,
  verificarSlowMode,
  handleAntiFlood,
  verificarAntiFlood,
  reivindicarAcaoAntiFlood,
  handleBoasVindasFoto,
  handleBoasVindasTexto,
  handleLegendaBoasVindasFoto,
  handleLegendaBoasVindasTexto,
  handleFundoBoasVindas,
  handleRestaurarBoasVindasPadrao,
  processarBemVindo,
  handleBotToggle,
  handleFecharAbrir,
  handleAutoFecharToggle,
  handleHorariosAutoFechar,
  handleLimparHorariosAutoFechar,
} = require('./configuracao');

const {
  handleIdGrupo,
  handleGrupInfo,
  handleListaAdm,
  handleListaMembros,
  handleTempo,
  handleAdvertencia,
  handleRanking,
  handleLinkGrupo,
  handleRegras,
  handleSetRegras,
  handleAdms,
  handleStatsGrupo,
} = require('./info');

const {
  handleSorteio,
  handleEnquete,
  registerPollVoteHandler,
  activePolls,
  handleTodos,
  handleAvisar,
  handleFixarGrupo,
} = require('./comunicacao');

const {
  isAdmin,
  getGroupOwner,
  isMuted,
  unmuteUser,
  setBemVindo,
} = require('./helpers');

const segurancaHandler = require('./seguranca');
const fotoHandler = require('./foto');
const solicitacoesHandler = require('./solicitacoes');
const figurinhaBanidasHandler = require('./figurinha-banidas');
const figurinhaConsequenciaHandler = require('./figurinha-consequencia');

// ═══════════════════════════════════════════════════════════════
// ─── !menuadm ─────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleMenuAdm(sock, msg, jid, getPrefix) {
  return require('../menus/admin').handleMenuAdm(sock, msg, jid, getPrefix);
}

// ═══════════════════════════════════════════════════════════════
// ─── EXPORTS ──────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

module.exports = {
  // Moderação de membros
  ...figurinhaBanidasHandler,
  ...figurinhaConsequenciaHandler,
  handleBan,
  handleMute,
  handleMutados,
  handleDesmute,
  handleReportar,
  handlePromoverRebaixar,
  handleLimparWarns,

  // Informação, estatísticas e listas
  handleRanking,
  handleIdGrupo,
  handleGrupInfo,
  handleListaAdm,
  handleListaMembros,
  handleTempo,
  handleRegras,
  handleSetRegras,
  handleAdms,
  handleStatsGrupo,

  // Interação com o grupo
  handleSorteio,
  handleEnquete,
  registerPollVoteHandler,
  activePolls,
  handleTodos,
  handleFecharAbrir,
  handleAutoFecharToggle,
  handleHorariosAutoFechar,
  handleLimparHorariosAutoFechar,
  handleLinkGrupo,
  handleApagarMsg,

  // Configurações
  handleAntiLink,
  handleContentFilter,
  CONTENT_FILTER_COMMANDS,
  handleAntiLinkGp,
  handleAutoSticker,
  handleSlowMode,
  handleAntiFlood,
  reivindicarAcaoAntiFlood,
  handleBoasVindasFoto,
  handleBoasVindasTexto,
  handleLegendaBoasVindasFoto,
  handleLegendaBoasVindasTexto,
  handleFundoBoasVindas,
  handleRestaurarBoasVindasPadrao,

  // Comunicação
  handleAvisar,
  handleFixarGrupo,
  handleMenuAdm,
  handleAceitar: solicitacoesHandler.handleAceitar,
  handleRecusar: solicitacoesHandler.handleRecusar,

  // Helpers para bot.js e router.js
  processarBemVindo,
  verificarSlowMode,
  verificarAntiFlood,
  reivindicarAcaoAntiFlood,
  isMuted,
  unmuteUser,
  isAdmin,
  getGroupOwner,
  handleRemoverReporte,
  handleAdvertencia,
  setBemVindo,
  handleBotToggle,
  ...segurancaHandler,
  ...fotoHandler,
};
