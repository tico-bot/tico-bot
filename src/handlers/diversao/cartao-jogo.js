'use strict';

function montarCartaoJogo(titulo, conteudo, { cabecalho = false } = {}) {
  const linhas = Array.isArray(conteudo)
    ? conteudo
    : String(conteudo ?? '').split('\n');

  const cartao = [
    ...(cabecalho ? [
      '╔══════════════════════╗',
      '       🔥 Tico 🔥',
      '╚══════════════════════╝',
      '',
    ] : []),
    titulo,
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    '',
    ...linhas,
    '',
    '━━━━━━━━━━━━━━━━━━━━━━━━',
  ];

  return cartao.join('\n');
}

module.exports = { montarCartaoJogo };
