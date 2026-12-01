'use strict';

const CABECALHO_PESCA = [
  '╔══════════════════════╗',
  '       🔥 Tico 🔥',
  '╚══════════════════════╝',
].join('\n');

const DIVISOR_PESCA = '━━━━━━━━━━━━━━━━━━━━━━━━';

function montarCartaoPesca(conteudo) {
  const corpo = String(conteudo ?? '').trim();
  if (corpo.startsWith(CABECALHO_PESCA)) return corpo;

  const linhas = corpo ? corpo.split(/\r?\n/) : ['🎣 *Tico Pesca*'];
  while (linhas.length && linhas[0].trim() === '') linhas.shift();

  // Cada comando pode ter divisores próprios entre secções; removemos apenas
  // os divisores finais para manter um único acabamento no cartão.
  while (linhas.length && (/^━{8,}$/u.test(linhas[linhas.length - 1].trim()) || linhas[linhas.length - 1].trim() === '')) {
    linhas.pop();
  }

  return [
    CABECALHO_PESCA,
    '',
    ...linhas,
    '',
    DIVISOR_PESCA,
  ].join('\n');
}

module.exports = {
  CABECALHO_PESCA,
  DIVISOR_PESCA,
  montarCartaoPesca,
};
