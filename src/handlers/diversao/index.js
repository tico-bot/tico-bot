/**
 * Handler de Diversão — Tico Bot
 * Arquivo principal que coordena brincadeiras, economia, menus, pets, missões, marketplace e pesca
 */

// ─── Importar módulos específicos (mesma pasta) ───────────────────────────

// Tico CLT — fachada de compatibilidade para o roteador existente.
const {
  handleProcurarEmprego,
  handleCargos,
  handleTrabalhar,
  handlePromocao,
  handleEmprego,
  handleDemitir,
  handleMenuWork,
  handleEmpresa,
  handleProporVaga,
  handlePropostas,
  handleAceitarProposta,
  handleRecusarProposta,
  handleMeuContrato,
  handleFolha,
  handleDemitirFuncionario,
  handlePedirDemissao,
} = require('../trabalho');

// brincadeiras
const {
  handleMiniGame, handleTapa, handleMatar, handleGay, handleHetero, handleSexo, handleLesbica, handleAura,
  handleDado, handleMoeda, handle8ball, handleShip, handleRolar,
  handleXingar, handleElogio, handleCrush, handleCantada, handleSafadeza,
  handleTiro, handleMorte, handleRoletaRussa, handleRoletaRussa2, handleRoletaRussa3,
  handleFalta, handleBaterFalta, handleEuNunca, handleAnagrama, handlePpt,
  handleVerdadeOuDesafio, handleConfissao, handleJulgamento, handlePodre, handleFrango,
  handleMaldizer, handleFortuna, handleCompatibilidade,
  handleTrans, handleCorno, handlePeitudo, handlePauzudo,
  handleBundudo, handleGordo, handleCuzudo, handleGado, handleBucetudo, handleWorldCup, handleBrasileirao,
} = require('./brincadeiras');
const { handleNumero } = require('./numero');

  // ── Filhos e família (7 comandos) ───────────────────────────────────────
const {
  handleTentarFilho,
  handleAdotarFilho,
  handleVerFilho,
  handleFamilia,
  handleCuidarFilhosLegado,
  handleAlimentarFilho,
  handleDormirFilho,
  handleCarinhoFilho,
  handleBrincarFilho,
  handleRemedioFilho,
  handleRenomearFilho,
  iniciarAgendador,
  tratarSaidaPessoaAdotada,
} = require('../familia');

// Economia
const {
  handleGold, handleLoja, handleLojaFood, handleLojaPet, handleLojaFamilia, handleLojaTec, handleLojaCasal,
  handleComprar, handleVender, handleInventario, handleLojaCategoria, handleSelecionarItemLoja,
  handleConfirmarCompraInterativa, handleCancelarCompraInterativa, handlePix, handlePixMulti, handlePixDoar,
  handleApostar, handleExtrato, handleGarimpar, handleMinerios, handleSlots, handleCorrida,
  getSaldoAtual, changeGold, ITENS_LOJA, handleRankGold,
  handleFazenda, handleLojaSementes, handlePlantar, handleColher, handleInvFazenda
} = require('./economia');

// Menus
const {
  handleMenuGold, handleMenuPrata, handleMenuPet,
  handleSistemaGold, handleSistemaPrata, handleSistemaPet,
  handleSistemaMedieval, handleMenuMarket,
} = require('./menus');

// Marketplace (v3.1 — sem dependência de handlePescar no require direto)
const {
  handleAvenda, handleBuscarOferta, handleOfertar, handleBuy,
  handleCancelarOferta, handleMinhasOfertas, handleHistoricoMarket,
  handleOfertasRecebidas, handleAceitarOfferta,
  Oferta, MarketLog, CONFIG: CONFIG_MARKET, registerCatalog
} = require('./marketplace');

// Pesca
const {
  handlePescar, handleVaras, handleIscas, handleComprarPesca,
  handleInventarioPesca, handleVenderPesca, handleRankingPesca, handleStatsPesca,
  VARAS_PESCA, ISCAS, CATALOGO_PESCA, PEIXES_E_ITENS
} = require('./pesca');

registerCatalog({ ...VARAS_PESCA, ...ISCAS, ...CATALOGO_PESCA });

// Quiz
// ✅ Correto
const {
  handleQuiz, handlePontos, handleRankJogos, quizState, hasActiveQuizForMessage, hasInteractiveQuizToken
} = require('./quiz');
const { handleQuizHelp } = require('./quizHelp');

// Economia - Banco do Quiz
const { handleBanco, handleResgatar, handleHistoricoBanco } = require('./banco');

// Missões
const {
  handleMissao, prepareDailyMissionState, findDailyMission, dailyMissionDefinitions
} = require('./missoes');

// Jogos extras
const {
  handleForca, handleLetra, handleChutar,
  handleAdivinha, handlePalpite,
  handleVelha, handleJogar,
  handleContas, handleResp,
  handleCharada, handleTermo, handleTentar,
  handleBatata, handlePassar, handleDuelo,
} = require('./jogosExtras');

const {
  handleCapturarPet, handleAlimentarPet, handleBrincarPet,
  handleStatusPet, handlePetRank, handlePets, handleCatalogoPersonagens, handleAbrigo,
  handleAdoptarPet, handleRenomearPet, handleSelecionarPet,
  handleBanharPet, handleVacinarPet, handleEquiparPet, handleDesequiparPet,
  handlePassearPet, handleTreinarPet, handleVisitarPet, handleDueloPet, handleCorridaPet,
  handleInteracaoColecaoPet,
  initPetScheduler, registerActiveGroup, handleCurarPet, handlePetToggle,
} = require('./pets');
const {
  handleIniciarTreinoPet, handleStatusTreinoPet, handleColetarTreinoPet,
  handleVerPetColecao, handleBuscarPetColecao,
} = require('./pets-rpg');
const ticoCreaturesHandler = require('./tico-creatures');

// Roubo
const {
  handleMenuRoubo, handleMenuSec, handleComprarRoubo, handleComprarSec,
  handleEquiparRoubo, handleEquiparSec, handleInvRoubo, handleInvSec,
  handleMeioSec, handleRoubar, handleRoubarBanco, handlePolicia,
} = require('./roubo');
// ─── Utilitários ────────────────────────────────────────────────────────────

function getUserId(msg) {
  // Em grupos, o participante é a identidade do utilizador; em privado, é o remoteJid.
  // Nunca comparar apenas os dígitos do PN/LID com os do JID da conversa.
  return msg?.key?.participant || msg?.key?.remoteJid || null;
}

async function initializePersistedData() {
  console.log('✅ Diversão handler inicializado com sucesso');
}

// ─── EXPORTS COMPLETO ───────────────────────────────────────────────────────

module.exports = {
  handleMiniGame,
  handleTapa,
  handleMatar,
  handleNumero,
  // ── Brincadeiras (34 funções) ──────────────────────────────────────────────
  handleGay,
  handleHetero,
  handleSexo,
  handleLesbica,
  handleAura,
  handleDado,
  handleMoeda,
  handle8ball,
  handleShip,
  handleRolar,
  handleXingar,
  handleElogio,
  handleCrush,
  handleCantada,
  handleSafadeza,
  handleTiro,
  handleMorte,
  handleRoletaRussa,
  handleRoletaRussa2,
  handleRoletaRussa3,
  handleFalta,
  handleBaterFalta,
  handleEuNunca,
  handleAnagrama,
  handlePpt,
  handleVerdadeOuDesafio,
  handleConfissao,
  handleJulgamento,
  handlePodre,
  handleFrango,
  handleMaldizer,
  handleFortuna,
  handleCompatibilidade,
  handleTrans,
  handleCorno,
  handlePeitudo,
  handlePauzudo,
  handleBundudo,
  handleGordo,
  handleCuzudo,
  handleGado,
  handleBucetudo,
  handleWorldCup,
  handleBrasileirao,
  // ── Economia (22 itens) ────────────────────────────────────────────────────
  handleGold,
  handleLoja,
  handleLojaFood,
  handleLojaPet,
  handleLojaFamilia,
  handleLojaTec,
  handleLojaCasal,
  handleLojaCategoria,
  handleSelecionarItemLoja,
  handleConfirmarCompraInterativa,
  handleCancelarCompraInterativa,
  handleComprar,
  handleVender,
  handleInventario,
  handlePix,
  handlePixMulti,
  handlePixDoar,
  handleApostar,
  handleExtrato,
  handleGarimpar,
  handleMinerios,
  handleSlots,
  handleCorrida,
  getSaldoAtual,
  changeGold,
  ITENS_LOJA,
  handleRankGold,
  handleFazenda,
  handleLojaSementes,
  handleInvFazenda,
  handlePlantar,
  handleColher,

  // ── Menus (6 funções) ──────────────────────────────────────────────────────
  handleMenuGold,
  handleMenuPrata,
  handleMenuPet,
  handleSistemaGold,
  handleSistemaPrata,
  handleSistemaPet,
  handleSistemaMedieval,
  handleMenuMarket,

  // ── Marketplace v3.1 (11 itens) ────────────────────────────────────────────
  handleAvenda,
  handleBuscarOferta,
  handleOfertar,
  handleBuy,
  handleCancelarOferta,
  handleMinhasOfertas,
  handleHistoricoMarket,
  handleOfertasRecebidas,   // compatibilidade retroativa
  handleAceitarOfferta,     // compatibilidade retroativa
  Oferta,
  MarketLog,
  CONFIG_MARKET,
  registerCatalog,

// ── Pesca (12 itens) ────────────────────────────────────────────────────────
  handlePescar,
  handleVaras,
  handleIscas,
  handleComprarPesca,
  handleInventarioPesca,
  handleVenderPesca,
  handleRankingPesca,
  handleStatsPesca,
  VARAS_PESCA,
  ISCAS,
  CATALOGO_PESCA,
  PEIXES_E_ITENS,

  // ── Quiz (6 itens) ────────────────────────────────────────────────────────
  handleQuiz,
  handleQuizHelp,
  handlePontos,
  handleRankJogos,
  hasActiveQuizForMessage,
  hasInteractiveQuizToken,
  handleForca,
  handleLetra,
  handleChutar,
  handleAdivinha,
  handlePalpite,
  handleVelha,
  handleJogar,
  handleContas,
  handleResp,
  handleCharada,
  handleTermo,
  handleTentar,
  handleBatata,
  handlePassar,
  handleDuelo,
  handleBanco,
  handleResgatar,
  quizState,
  handleHistoricoBanco,

  // ── Missões (4 itens) ─────────────────────────────────────────────────────
  handleMissao,
  prepareDailyMissionState,
  findDailyMission,
  dailyMissionDefinitions,

  // ── Filhos e família (8 itens) ───────────────────────────────────────────
handleTentarFilho,
handleAdotarFilho,
handleVerFilho,
handleFamilia,
handleCuidarFilhosLegado,
handleAlimentarFilho,
handleDormirFilho,
handleCarinhoFilho,
handleBrincarFilho,
handleRemedioFilho,
handleRenomearFilho,
iniciarAgendador,
tratarSaidaPessoaAdotada,

  // ── Pets (14 itens) ───────────────────────────────────────────────────────
  handleCapturarPet,
  handleAdoptarPet,
  handleAlimentarPet,
  handleBrincarPet,
  handleStatusPet,
  handlePetRank,
  handlePets,
  handleInteracaoColecaoPet,
  handleAbrigo,
  handleCatalogoPersonagens,
  handleSelecionarPet,
  handleBanharPet,
  handleVacinarPet,
  handleEquiparPet,
  handleDesequiparPet,
  handlePassearPet,
  handleTreinarPet,
  handleVisitarPet,
  handleDueloPet,
  handleCorridaPet,
  initPetScheduler,
  registerActiveGroup,
  handleRenomearPet,
  handleCurarPet,
  handlePetToggle,
  handleIniciarTreinoPet,
  handleStatusTreinoPet,
  handleColetarTreinoPet,
  handleVerPetColecao,
  handleBuscarPetColecao,

  // ── Tico Creatures (consultas somente de leitura) ─────────────────────────
  handleBestiario: ticoCreaturesHandler.handleBestiario,
  handleListarCriaturas: ticoCreaturesHandler.handleListarCriaturas,
  handleVerCriatura: ticoCreaturesHandler.handleVerCriatura,
  handleVerEncontro: ticoCreaturesHandler.handleVerEncontro,
  handleRegioesCriatura: ticoCreaturesHandler.handleRegioes,
  handleRecursosCriatura: ticoCreaturesHandler.handleRecursos,
  handleDesenvolvimentoCriatura: ticoCreaturesHandler.handleDesenvolvimento,
  handleCriarExpedicao: ticoCreaturesHandler.handleCriarExpedicao,
  handleSintonizar: ticoCreaturesHandler.handleSintonizar,
  handleIniciarTreinoCriatura: ticoCreaturesHandler.handleIniciarTreinoCriatura,
  handleResgatarTreinoCriatura: ticoCreaturesHandler.handleResgatarTreinoCriatura,
  handleDistribuirPontosCriatura: ticoCreaturesHandler.handleDistribuirPontosCriatura,
  handleProgressoCriatura: ticoCreaturesHandler.handleProgressoCriatura,
  handleEquipeCriaturas: ticoCreaturesHandler.handleEquipe,
  handleCompanheiroCriatura: ticoCreaturesHandler.handleCompanheiro,
  handleTecnicasCriatura: ticoCreaturesHandler.handleTecnicas,
  handleEconomiaCriatura:ticoCreaturesHandler.handleEconomiaCriatura,
  handleChefeCriatura: ticoCreaturesHandler.handleChefe,
  handleDesafiarCriatura: ticoCreaturesHandler.handleDesafiar,
  handleAceitarBatalhaCriatura: ticoCreaturesHandler.handleAceitar,
  handleRecusarBatalhaCriatura: ticoCreaturesHandler.handleRecusar,
  handleConsultarBatalhaCriatura: ticoCreaturesHandler.handleConsultar,
  handleTecnicaBatalhaCriatura: ticoCreaturesHandler.handleTecnica,
  handleGuardarBatalhaCriatura: ticoCreaturesHandler.handleGuardar,
  handleTrocarBatalhaCriatura: ticoCreaturesHandler.handleTrocar,
  handleDesistirBatalhaCriatura: ticoCreaturesHandler.handleDesistir,
  handleHistoricoBatalhaCriatura: ticoCreaturesHandler.handleHistorico,

// ── Roubo (14 itens) ──────────────────────────────────────────────────────
  handleMenuRoubo,
  handleMenuSec,
  handleComprarRoubo,
  handleComprarSec,
  handleEquiparRoubo,
  handleEquiparSec,
  handleInvRoubo,
  handleInvSec,
  handleMeioSec,
  handleRoubar,
  handleRoubarBanco,
  handlePolicia,

// Tico CLT
  handleProcurarEmprego,
  handleCargos,
  handleTrabalhar,
  handlePromocao,
  handleEmprego,
  handleDemitir,
  handleMenuWork,
  handleEmpresa,
  handleProporVaga,
  handlePropostas,
  handleAceitarProposta,
  handleRecusarProposta,
  handleMeuContrato,
  handleFolha,
  handleDemitirFuncionario,
  handlePedirDemissao,

  // ── Utilitários (2 funções) ───────────────────────────────────────────────
  getUserId,
  initializePersistedData,
};