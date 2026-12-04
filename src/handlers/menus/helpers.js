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
  if (/^(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*)?\*[^*]{3,}\*$/u.test(texto)) return true;

  const letras = texto.replace(/[^\p{L}\p{N}]/gu, '');
  return letras.length >= 4
    && letras === letras.toLocaleUpperCase('pt-BR')
    && !/[.!?]/u.test(texto);
}

function obterIconeMenu(titulo) {
  const texto = String(titulo || '').toLocaleUpperCase('pt-BR');
  const correspondencias = [
    [/PRINCIPAL/u, '🏠'],
    [/JOGOS|DIVERSÃO|BRINCADEIRAS/u, '🎮'],
    [/UTILIDADES/u, '🔧'],
    [/DOWNLOAD/u, '📥'],
    [/ADMINISTRAÇÃO|ADMINISTRACAO/u, '🛡️'],
    [/FIGURINHAS|EFEITOS|ALTERADORES/u, '🎨'],
    [/CASAL|RELACIONAMENTO/u, '❤️'],
    [/FILHOS/u, '👶'],
    [/TICO VIP|VIP/u, '👑'],
    [/ANIVERSÁRIO|ANIVERSARIO/u, '🎂'],
    [/FUTEBOL/u, '⚽'],
    [/PRATA|ECONOMIA/u, '💰'],
    [/PERSONAGEN|PETS/u, '🐾'],
    [/MEDIEVAL/u, '🏰'],
    [/MARKETPLACE|MERCADO/u, '🛒'],
    [/TRABALHO|EMPREGO/u, '💼'],
    [/MORSE|TEXTO/u, '🌐'],
  ];

  const encontrado = correspondencias.find(([padrao]) => padrao.test(texto));
  return encontrado ? encontrado[1] : '📋';
}

function formatarTituloMenu(titulo) {
  const partes = String(titulo || '').match(/^(\S{1,4})\s+(.+)$/u);
  const temIconeInicial = partes && /\p{Extended_Pictographic}/u.test(partes[1]);
  const icone = temIconeInicial ? partes[1] : obterIconeMenu(titulo);
  const texto = temIconeInicial ? partes[2] : titulo;
  return icone + ' *' + texto + '*';
}

/**
 * Apresenta todos os menus no mesmo cartão visual do /quiz.
 * Mantém os comandos e as descrições; apenas organiza título, seções e divisórias.
 */
function decorarMenuTico(texto, tituloInformado = '') {
  const linhasOriginais = String(texto ?? '').replace(/\r/g, '').split('\n');
  let titulo = limparTituloMenu(tituloInformado);
  let inicioCorpo = 0;

  while (inicioCorpo < linhasOriginais.length && !linhasOriginais[inicioCorpo].trim()) {
    inicioCorpo++;
  }

  if (!titulo) {
    const limiteBusca = Math.min(linhasOriginais.length, inicioCorpo + 7);
    const indiceTitulo = linhasOriginais
      .slice(inicioCorpo, limiteBusca)
      .findIndex(linha => /\bMENU\b|CENTRAL DE|CENTRAL DO|COMO FUNCIONAM|COMO FUNCIONA|SISTEMA DE PRATA|MARKETPLACE|BRINCADEIRAS|LOJA DE|FUTEBOL|TICO VIP|GUIA MEDIEVAL|PERSONAGENS/iu.test(linha));

    if (indiceTitulo >= 0) {
      inicioCorpo += indiceTitulo;
      titulo = limparTituloMenu(linhasOriginais[inicioCorpo]);
      inicioCorpo++;
    }
  }

  if (!titulo) {
    const cabecalhoTico = /^╔/u.test(linhasOriginais[inicioCorpo]?.trim() || '')
      && /Tico/i.test(linhasOriginais[inicioCorpo + 1] || '')
      && /^╚/u.test(linhasOriginais[inicioCorpo + 2]?.trim() || '');
    if (cabecalhoTico) inicioCorpo += 3;

    while (inicioCorpo < linhasOriginais.length && !linhasOriginais[inicioCorpo].trim()) {
      inicioCorpo++;
    }

    if (linhasOriginais[inicioCorpo] && ehTituloSecao(linhasOriginais[inicioCorpo].trim())) {
      titulo = limparTituloMenu(linhasOriginais[inicioCorpo]);
      inicioCorpo++;
    }
  }

  if (!titulo) titulo = 'MENU PRINCIPAL';

  const corpo = linhasOriginais.slice(inicioCorpo).filter(linha => {
    const t = linha.trim();
    if (!t) return true;
    if (/^[╔╭╚╰].*[╗╮╝]$/u.test(t)) return false;
    if (/^│.*│$/u.test(t)) return false;
    if (/^🔥\s*Tico\s*🔥$/u.test(t)) return false;
    if (/^━{6,}$/u.test(t) || /^═{6,}$/u.test(t)) return false;
    return true;
  });

  const ehMenuPPP = /\bPPP\b/u.test(titulo);
  const divisor = ehMenuPPP ? '━━━━━━━━━━━━' : '━━━━━━━━━━━━━━━━━━━━━━━━';
  const saida = ehMenuPPP
    ? [
      '🔥 *TICO*',
      divisor,
      '',
      formatarTituloMenu(titulo),
      divisor,
      '',
    ]
    : [
      '╔══════════════════════╗',
      '       🔥 Tico 🔥',
      '╚══════════════════════╝',
      '',
      formatarTituloMenu(titulo),
      divisor,
      '',
    ];

  for (const linha of corpo) {
    const t = linha.trim();

    if (!t) {
      if (saida[saida.length - 1] !== '') saida.push('');
      continue;
    }

    if (/^━{6,}$/u.test(t) || /^═{6,}$/u.test(t)) continue;

    if (ehTituloSecao(t)) {
      while (saida[saida.length - 1] === '') saida.pop();
      if (saida[saida.length - 1] !== divisor) {
        saida.push('', divisor);
      }
      const rotulo = /\*[^*]{3,}\*/u.test(t) ? t : '*' + t + '*';
      saida.push(rotulo);
      continue;
    }

    saida.push(linha.replace(/\s+$/u, ''));
  }

  while (saida[saida.length - 1] === '') saida.pop();
  if (saida[saida.length - 1] === divisor) saida.pop();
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
