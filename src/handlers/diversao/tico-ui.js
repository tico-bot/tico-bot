'use strict';

const CABECALHO_TICO = [
  '╔══════════════════════╗',
  '       🔥 Tico 🔥',
  '╚══════════════════════╝',
].join('\n');

const DIVISOR_TICO = '━━━━━━━━━━━━━━━━━━━━━━━━';

/**
 * Aplica a identidade visual padrão do Tico a uma mensagem.
 * Mantém divisores internos, remove apenas acabamentos antigos repetidos
 * e evita duplicar o cabeçalho quando o cartão já foi formatado.
 */
function montarCartaoTico(conteudo) {
  const corpo = String(conteudo ?? '').trim();
  if (corpo.startsWith(CABECALHO_TICO)) return corpo;

  const linhas = corpo ? corpo.split(/\r?\n/) : ['✨ *Tico*'];
  while (linhas.length && linhas[0].trim() === '') linhas.shift();

  while (
    linhas.length &&
    (/^━{8,}$/u.test(linhas[linhas.length - 1].trim()) || linhas[linhas.length - 1].trim() === '')
  ) {
    linhas.pop();
  }

  return [
    CABECALHO_TICO,
    '',
    ...linhas,
    '',
    DIVISOR_TICO,
  ].join('\n');
}

/**
 * Envia mensagens no cartão oficial sem alterar opções do WhatsApp,
 * como quoted, edit, mentions ou outros metadados.
 */
function enviarMensagemTico(sock, jid, conteudo, opcoes) {
  if (!conteudo || typeof conteudo !== 'object' || Array.isArray(conteudo)) {
    return sock.sendMessage(jid, conteudo, opcoes);
  }

  const payload = { ...conteudo };
  if (typeof payload.text === 'string') {
    payload.text = montarCartaoTico(payload.text);
  }

  return sock.sendMessage(jid, payload, opcoes);
}

module.exports = {
  CABECALHO_TICO,
  DIVISOR_TICO,
  montarCartaoTico,
  enviarMensagemTico,
};
