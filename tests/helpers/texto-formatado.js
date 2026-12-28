'use strict';

// Junta apenas continuacoes visuais, preservando as demais quebras e molduras.
function juntarContinuacoesVisuais(texto) {
  return typeof texto === 'string' ? texto.replace(/\r?\n┋  +/gu, ' ') : texto;
}

// Normaliza texto para verificacoes que nao dependem de linhas.
function normalizarTextoFormatado(texto) {
  return juntarContinuacoesVisuais(String(texto ?? '')).replace(/\s+/gu, ' ').trim();
}

module.exports = { normalizarTextoFormatado, juntarContinuacoesVisuais };
