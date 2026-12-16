'use strict';

// Fachada de compatibilidade: os módulos antigos continuam a importar
// ../fetchurl, enquanto a implementação pertence ao Tico Connect.
module.exports = require('./services/tico-connect');
