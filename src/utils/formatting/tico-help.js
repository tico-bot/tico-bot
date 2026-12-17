'use strict';

function prefixoDoComando(texto, comando) {
  const escaped = String(comando || '').replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  const match = String(texto || '').match(new RegExp('^([!.,/#])' + escaped + '(?=\\s|$)', 'i'));
  return match?.[1] || '!';
}

function criarAjudaTico({
  comando,
  prefixo = '!',
  titulo = 'COMO USAR O COMANDO',
  descricao = '',
  formato = '',
  exemplos = [],
  observacoes = [],
  relacionados = [],
  usarCartaoOficial = false,
  compactarCabecalho = false,
}) {
  if (usarCartaoOficial) {
    const { formatarCartaoTico, compactarCabecalhoCartaoTico } = require('../mensagens');
    const linhas = [];

    if (descricao) linhas.push(descricao);
    linhas.push('', '*COMO USAR*');
    if (formato) linhas.push(prefixo + comando + ' ' + formato);

    if (exemplos.length) {
      linhas.push('', '*EXEMPLOS*');
      for (const exemplo of exemplos) {
        linhas.push(String(exemplo).startsWith(prefixo) ? exemplo : prefixo + comando + ' ' + exemplo);
      }
    }

    if (observacoes.length) {
      linhas.push('', '*OBSERVAÇÕES*');
      linhas.push(...observacoes);
    }

    if (relacionados.length) {
      linhas.push('', '*COMANDOS RELACIONADOS*');
      linhas.push(...relacionados);
    }

    const cartao = formatarCartaoTico('📘 ' + titulo, linhas);
    return compactarCabecalho ? compactarCabecalhoCartaoTico(cartao) : cartao;
  }

  const linhas = [
    '╔══════════════════════╗',
    '       🔥 Tico 🔥',
    '╚══════════════════════╝',
    '',
    '📘 *' + titulo + '*',
  ];

  if (descricao) linhas.push(descricao);
  linhas.push('━━━━━━━━━━━━━━━━━━━━━━━━', '', '📌 *COMO USAR*');
  if (formato) linhas.push('▸ ' + prefixo + comando + ' ' + formato);

  if (exemplos.length) {
    linhas.push('', '💡 *EXEMPLOS*');
    for (const exemplo of exemplos) {
      linhas.push('▸ ' + (String(exemplo).startsWith(prefixo) ? exemplo : prefixo + comando + ' ' + exemplo));
    }
  }

  if (observacoes.length) {
    linhas.push('', 'ℹ️ *DICAS*');
    for (const observacao of observacoes) linhas.push('• ' + observacao);
  }

  if (relacionados.length) {
    linhas.push('', '🔗 *COMANDOS RELACIONADOS*');
    for (const relacionado of relacionados) linhas.push('▸ ' + relacionado);
  }

  linhas.push('━━━━━━━━━━━━━━━━━━━━━━━━');
  return linhas.join('\n');
}

async function enviarAjudaTico(sock, msg, jid, opcoes) {
  if (!sock || typeof sock.sendMessage !== 'function') {
    throw new TypeError('[tico-help] sock.sendMessage não está disponível.');
  }
  if (typeof jid !== 'string' || !jid.trim()) {
    throw new TypeError('[tico-help] JID de destino inválido.');
  }
  const texto = criarAjudaTico(opcoes);
  await sock.sendMessage(jid, { text: texto }, msg ? { quoted: msg } : {});
  return texto;
}

module.exports = {
  prefixoDoComando,
  criarAjudaTico,
  enviarAjudaTico,
};
