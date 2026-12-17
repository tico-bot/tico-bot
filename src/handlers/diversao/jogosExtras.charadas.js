'use strict';

// Agrega os quatro módulos do banco adicional para manter cada catálogo compacto.
const CHARADAS_ADICIONAIS = [
  ...require('./jogosExtras.charadas-01').CHARADAS_ADICIONAIS,
  ...require('./jogosExtras.charadas-02').CHARADAS_ADICIONAIS,
  ...require('./jogosExtras.charadas-03').CHARADAS_ADICIONAIS,
  ...require('./jogosExtras.charadas-04').CHARADAS_ADICIONAIS
];

module.exports = { CHARADAS_ADICIONAIS };
