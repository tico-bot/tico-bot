'use strict';

const { getCarteira, resolverCarteiraCompra, alterarGold, alterarGoldSeguro } = require('./prata');
const { rankingGold, rankingXp }                       = require('./ranking');
const { transferirGold }                               = require('./transferencia');
const { comprarComGold, venderComGold }                = require('./compras');
const { formatarNumeroBR } = require('../numberFormat');
const { resolveJidComLid }                             = require('../identity');

function formatarSaldo(valor, carteira) {
  return `${formatarNumeroBR(valor)} prata`;
}

module.exports = {
  getCarteira,
  resolverCarteiraCompra,
  alterarGold,
  alterarGoldSeguro,
  rankingGold,
  rankingXp,
  transferirGold,
  comprarComGold,
  venderComGold,
  formatarSaldo,

  // Compat: quem ainda importar resolverJidCarteira daqui continua
  // funcionando. Migre pra require('../identity').resolveJidComLid
  // direto e remova este alias depois.
  resolverJidCarteira: resolveJidComLid,
};