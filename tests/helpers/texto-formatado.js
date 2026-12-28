'use strict';

// Junta as continuações visuais sem apagar conteúdo ou pontuação.
function normalizarTextoFormatado(texto) {
  return String(texto ?? '').replace(/\r?\n┋  +/gu, ' ').replace(/\s+/gu, ' ').trim();
}

module.exports = { normalizarTextoFormatado };
