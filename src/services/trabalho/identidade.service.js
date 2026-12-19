'use strict';

const repository = require('../../repositories/trabalho');

function aliasesIntersect(a = [], b = []) {
  const set = new Set(repository.normalizarAliases(a));
  return repository.normalizarAliases(b).some(value => set.has(value));
}

module.exports = { aliasesIntersect };
