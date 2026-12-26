'use strict';

const path = require('path');

const { ITENS_LOJA } = require(path.join(__dirname, '..', '..', '..', 'config', 'economia'));
const { getSaldoGrupo } = require('./_shared');

const {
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
} = require('./loja');

const { handleGarimpar, handleMinerios } = require('./garimpo');
const { handleSlots, handleCorrida, handleApostar } = require('./cassino');
const { handlePix, handlePixMulti, handlePixDoar, handleGive } = require('./transferencia');
const { handleExtrato } = require('./extrato');
const { handleRankGold } = require('./ranking');
const { handlePlantar } = require('./fazenda');
const { handleColher } = require('./fazenda-colheita');
const { handleFazenda } = require('./fazenda-painel');
const { handleLojaSementes } = require('./fazenda-loja');
const { handleInvFazenda } = require('./fazenda-inventario');

const { alterarGold } = require('../../../utils/carteira');

module.exports = {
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
  handleGive,
  handleApostar,
  handleExtrato,
  handleGarimpar,
  handleMinerios,
  handleSlots,
  handleCorrida,
  getSaldoGrupo,
  getSaldoAtual: getSaldoGrupo,
  changeGold: alterarGold,
  ITENS_LOJA,
  handleRankGold,
  handleFazenda,
  handleLojaSementes,
  handleInvFazenda,
  handlePlantar,
  handleColher,
};
