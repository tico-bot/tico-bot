'use strict';

const {
  PET_SYSTEM,
  getPersonagem,
  replyWithPetImage,
  getUserId,
  formatarMensagemPet,
  reply,
  aplicarExperienciaPet,
} = require('./pets/comum');
const { persistirCarteiraPets, getPet, invalidarCachePet, savePet, getPetCollection } = require('./pets/persistencia');
const { resolverBolaCaptura } = require('./pets/itens');
const { getSpawnAtivo, handleCapturarPet } = require('./pets/captura');
const { handleAlimentarPet, handleBrincarPet, handleCurarPet } = require('./pets/cuidados');
const {
  handleSelecionarPet,
  handleBanharPet,
  handleVacinarPet,
  handleEquiparPet,
  handleDesequiparPet,
  handlePassearPet,
  handleTreinarPet,
  handleVisitarPet,
} = require('./pets/treino');
const { handleDueloPet, handleCorridaPet } = require('./pets/competicao');
const {
  handleRenomearPet,
  handlePetRank,
  handlePets,
  handleInteracaoColecaoPet,
  handleCatalogoPersonagens,
} = require('./pets/colecao');
const { handleAbrigo, handleAdoptarPet } = require('./pets/abrigo');
const { grupoPodeReceberSpawn, triggerSpawn, registerActiveGroup, initPetScheduler } = require('./pets/agenda');
const { handleStatusPet, handlePetToggle } = require('./pets/status');

// ─── EXPORTAR ─────────────────────────────────────────────────────────────────

module.exports = {
  // Inicialização — chame no boot
  initPetScheduler,
  registerActiveGroup,

  // Handlers de comandos
  handleCapturarPet,
  handleAdoptarPet,
  handleAlimentarPet,
  handleBrincarPet,
  handleCurarPet,
  handleRenomearPet,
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
  handlePetRank,
  handlePets,
  handleInteracaoColecaoPet,
  handleCatalogoPersonagens,
  handleAbrigo,
  handleStatusPet,
  handlePetToggle,

  // Utilitários externos
  triggerSpawn,
  grupoPodeReceberSpawn,
  PET_SYSTEM,
  getSpawnAtivo,
  persistirCarteiraPets,
  getUserId,
  getPet,
  getPetCollection,
  savePet,
  aplicarExperienciaPet,
  getPersonagem,
  reply,
  replyWithPetImage,
  formatarMensagemPet,
  resolverBolaCaptura,
  invalidarCachePet,
};
