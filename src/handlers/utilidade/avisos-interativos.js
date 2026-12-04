'use strict';

function escolherAvisoInterativo(variantes, ultimoAviso = '') {
  const opcoes = [...new Set(
    (Array.isArray(variantes) ? variantes : [])
      .filter(mensagem => typeof mensagem === 'string')
      .map(mensagem => mensagem.trim())
      .filter(Boolean)
  )];

  if (!opcoes.length) return '';
  const semRepeticao = opcoes.length > 1
    ? opcoes.filter(mensagem => mensagem !== ultimoAviso)
    : opcoes;
  const disponiveis = semRepeticao.length ? semRepeticao : opcoes;
  const indice = Math.min(disponiveis.length - 1, Math.floor(Math.random() * disponiveis.length));
  return disponiveis[indice];
}

module.exports = { escolherAvisoInterativo };
