'use strict';

// Atlas devolve códigos variáveis para bloqueios de quota; o texto do
// servidor identifica a condição sem confundir uma disputa pelo lock.
function isMongoQuotaError(error) {
  const message = String(error?.message || error || '');
  return /(?:over your space quota|storage quota exceeded|writes are blocked on your cluster)/i.test(message);
}

module.exports = { isMongoQuotaError };
