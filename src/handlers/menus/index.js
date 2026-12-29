'use strict';

// ─── Centralização Total de Menus (Única Fonte de Verdade) ────────────────────

const { handleMenu }                         = require('./principal');
const { handleMenuUtil, handleMenuBaixar }   = require('./utilidades');
const { handleMenuJogos } = require('./jogos');
const { handleMenuPrata, handleSistemaPrata } = require('./prata');
const { handleMenuPet, handleSistemaPet }    = require('./pet');
const { handleMenuCriaturas } = require('./criaturas');
const { handleMenuPPP }                      = require('./ppp');
const { handleSistemaMedieval }             = require('./medieval');
const { handleMenuMarket }                  = require('./market');
const { handleMenuWork }                    = require('./trabalho');
const { handleMenuRelacionamento, handleMenuFilho } = require('./casal');
const { handleMenuAdm }                     = require('./admin');
const { handleMenuVip }                     = require('./vip');

module.exports = {
  handleMenu,
  handleMenuUtil,
  handleMenuBaixar,
  handleMenuJogos,
  handleMenuPrata,
  handleSistemaPrata,
  // Aliases internos mantidos para compatibilidade.
  handleMenuGold: handleMenuPrata,
  handleSistemaGold: handleSistemaPrata,
  handleMenuPet,
  handleMenuCriaturas,
  handleSistemaPet,
  handleMenuPPP,
  handleSistemaMedieval,
  handleMenuMarket,
  handleMenuWork,
  handleMenuRelacionamento,
  handleMenuFilho,
  handleMenuAdm,
  handleMenuVip,
};
