'use strict';

/** Resolve o prefixo do grupo sem deixar uma configuração inválida quebrar o menu. */
function obterPrefixo(jid, getPrefix) {
  try {
    const prefixo = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
    return typeof prefixo === 'string' && prefixo.trim() ? prefixo.trim() : '!';
  } catch (error) {
    return '!';
  }
}

function limparTituloMenu(valor) {
  return String(valor ?? '')
    .replace(/\*/g, '')
    .replace(/[╔╭╚╰║│┃═━┏┓┗┛]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function ehTituloSecao(linha) {
  const texto = String(linha ?? '').trim();
  if (!texto) return false;
  const negrito = texto.match(/^\*([^*]{3,})\*$/u);
  if (negrito) return limparTituloMenu(negrito[1]).length > 2;
  const letras = texto.replace(/[^\p{L}\p{N}]/gu, '');
  return letras.length >= 4 && letras === letras.toLocaleUpperCase('pt-BR') && !/[.!?]/u.test(texto);
}

/**
 * Padroniza os menus com a identidade visual do Tico.
 * O conteúdo dos comandos é preservado; apenas cabeçalhos, seções e molduras mudam.
 */
function decorarMenuTico(texto, tituloInformado = '') {
  const linhasOriginais = String(texto ?? '').replace(/\r/g, '').split('\n');
  let titulo = limparTituloMenu(tituloInformado);
  let inicioCorpo = 0;

  while (inicioCorpo < linhasOriginais.length && !linhasOriginais[inicioCorpo].trim()) inicioCorpo++;

  const primeiras = linhasOriginais.slice(inicioCorpo, inicioCorpo + 5);
  const indiceTitulo = primeiras.findIndex(linha => /\bMENU\b|CENTRAL DE|COMO FUNCIONAM|COMO FUNCIONA|SISTEMA DE PRATA|MARKETPLACE|BRINCADEIRAS|LOJA DE|FUTEBOL|TICO VIP/iu.test(linha));
  if (!titulo && indiceTitulo >= 0) {
    titulo = limparTituloMenu(primeiras[indiceTitulo]);
    inicioCorpo += indiceTitulo + 1;
    while (inicioCorpo < linhasOriginais.length && !linhasOriginais[inicioCorpo].trim()) inicioCorpo++;
  }

  if (!titulo) {
    const cabecalhoTico = /^╔/u.test(linhasOriginais[inicioCorpo]?.trim() || '')
      && /Tico/i.test(linhasOriginais[inicioCorpo + 1] || '')
      && /^╚/u.test(linhasOriginais[inicioCorpo + 2]?.trim() || '');
    if (cabecalhoTico) inicioCorpo += 3;
    while (inicioCorpo < linhasOriginais.length && !linhasOriginais[inicioCorpo].trim()) inicioCorpo++;
    if (linhasOriginais[inicioCorpo] && ehTituloSecao(linhasOriginais[inicioCorpo].trim())) {
      titulo = limparTituloMenu(linhasOriginais[inicioCorpo]);
      inicioCorpo++;
    }
  }

  if (!titulo) titulo = 'MENU PRINCIPAL';

  const corpo = linhasOriginais.slice(inicioCorpo).filter((linha, indice, array) => {
    const t = linha.trim();
    if (/^[╔╭╚╰].*[╗╮╝]$/u.test(t)) return false;
    if (/^🔥\s*Tico\s*🔥$/u.test(t)) return false;
    if (/^━{6,}$/u.test(t) || /^═{6,}$/u.test(t)) return false;
    return true;
  });
  while (corpo.length && !corpo[0].trim()) corpo.shift();
  while (corpo.length && !corpo[corpo.length - 1].trim()) corpo.pop();

  const saida = [
    '╔══════════════════════╗',
    '       🔥 Tico 🔥',
    '╚══════════════════════╝',
    '',
    '╭━━━〔 ' + titulo + ' 〕━━━╮',
    '╰━━━━━━━━━━━━━━━━━━━━━━╯',
  ];

  let secaoAberta = false;
  let linhaVaziaAnterior = false;
  const fecharSecao = () => {
    if (!secaoAberta) return;
    saida.push('┗━━━━━━━━━━━━━━━━━━━━━━┛');
    secaoAberta = false;
  };

  for (const linha of corpo) {
    const t = linha.trim();
    if (!t) {
      if (secaoAberta && !linhaVaziaAnterior) saida.push('┃');
      linhaVaziaAnterior = true;
      continue;
    }
    if (/^━{6,}$/u.test(t) || /^═{6,}$/u.test(t)) continue;

    if (ehTituloSecao(t)) {
      fecharSecao();
      if (saida[saida.length - 1] !== '') saida.push('');
      const rotulo = limparTituloMenu(t);
      saida.push('┏━━〔 ' + rotulo + ' 〕━━┓');
      secaoAberta = true;
      linhaVaziaAnterior = false;
      continue;
    }

    if (!secaoAberta) {
      saida.push('┏━━〔 ✨ INFORMAÇÕES 〕━━┓');
      secaoAberta = true;
    }
    saida.push('┃ ' + linha.replace(/\s+$/u, ''));
    linhaVaziaAnterior = false;
  }

  fecharSecao();
  saida.push('', '━━━━━━━━━━━━━━━━━━━━━━━━', '╰━━━━━━━━ ✦ 🔥 TICO BOT 🔥 ✦ ━━━━━━━━╯');
  return saida.join('\n');
}

/** Envia um menu de texto já decorado, citando a mensagem original quando disponível. */
async function enviarMenu(sock, msg, jid, texto, titulo) {
  if (!sock || typeof sock.sendMessage !== 'function') {
    throw new TypeError('[menus] sock.sendMessage não está disponível.');
  }
  if (typeof jid !== 'string' || !jid.trim()) {
    throw new TypeError('[menus] JID de destino inválido.');
  }
  await sock.sendMessage(jid, { text: decorarMenuTico(texto, titulo) }, msg ? { quoted: msg } : {});
}

module.exports = { obterPrefixo, enviarMenu, decorarMenuTico };