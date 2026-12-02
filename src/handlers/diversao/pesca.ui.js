'use strict';

const {
  CABECALHO_TICO,
  DIVISOR_TICO,
  RODAPE_TICO,
  montarCartaoTico,
} = require('./tico-ui');

const CABECALHO_PESCA = CABECALHO_TICO;
const DIVISOR_PESCA = DIVISOR_TICO;
const RODAPE_PESCA = RODAPE_TICO;

function montarCartaoPesca(conteudo) {
  const corpo = String(conteudo ?? '').trim();
  return montarCartaoTico(corpo || '🎣 *PESCA DO TICO*');
}

module.exports = {
  CABECALHO_PESCA,
  DIVISOR_PESCA,
  RODAPE_PESCA,
  montarCartaoPesca,
};
