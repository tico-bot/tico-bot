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
  handlePromoverModerador,
  handleRebaixarModerador,
  handleModeradores,
} = require('./moderadores');

const {
  handleLegendaBan,
  handleFundoBan,
  handleBanConfig,
  handleBanPadrao,
  obterConfigBan,
} = require('./ban-personalizacao');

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

const { handleMinhaAtividade } = require('./info.minha-atividade');

const {
  handleIdGrupo,
  handleGrupInfo,
  handleListaAdm,
  handleListaMembros,
  handleTempo,
  handleAdvertencia,  handleRankingAtividade,
  handleLinkGrupo,
  handleRegras,
  handleSetRegras,
  handleAdms,
  handleFiltros,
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
const antiDeleteHandler = require('./anti-delete');
const antiEditHandler = require('./anti-edit');
const gatilhosHandler = require('./gatilhos');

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
  handleLegendaBan,
  handleFundoBan,
  handleBanConfig,
  handleBanPadrao,
  obterConfigBan,
  ...figurinhaBanidasHandler,
  ...figurinhaConsequenciaHandler,
  handleBan,
  handleMute,
  handleMutados,
  handleDesmute,
  handleReportar,
  handlePromoverRebaixar,
  handlePromoverModerador,
  handleRebaixarModerador,
  handleModeradores,
  handleLimparWarns,

  // Informação, estatísticas e listas  handleMinhaAtividade,  handleRankingAtividade,
  handleIdGrupo,
  handleGrupInfo,
  handleListaAdm,
  handleListaMembros,
  handleTempo,
  handleRegras,
  handleSetRegras,
  handleAdms,
  handleFiltros,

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
  handleAntiDelete: antiDeleteHandler.handleAntiDelete,
  handleAntiEdit: antiEditHandler.handleAntiEdit,
  handleGatilhos: gatilhosHandler.handleGatilhos,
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
