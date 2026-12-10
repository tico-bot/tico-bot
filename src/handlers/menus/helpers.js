'use strict';

const stringWidth = require('string-width');

const MOLDURA_SUPERIOR = '╭────── ⋆｡°✧°｡⋆ ──────╮';
const PREFIXOS_VALIDOS = '!#./,+';
const ORNAMENTO_MOLDURA = '⋆｡°✧°｡⋆';
const MARGEM_VISUAL_TITULO = 8;

function criarMolduraMenu(linhaTitulo, superior = true) {
  const larguraBase = stringWidth(MOLDURA_SUPERIOR);
  const larguraDesejada = Math.max(
    larguraBase,
    stringWidth(String(linhaTitulo ?? '')) + MARGEM_VISUAL_TITULO,
  );
  const extensao = Math.max(0, Math.ceil(larguraDesejada - larguraBase));
  const antes = Math.ceil(extensao / 2);
  const depois = extensao - antes;
  const cantoEsquerdo = superior ? '╭' : '╰';
  const cantoDireito = superior ? '╮' : '╯';

  return cantoEsquerdo + '─'.repeat(6 + antes) + ' ' + ORNAMENTO_MOLDURA + ' ' +
    '─'.repeat(6 + depois) + cantoDireito;
}

function obterPrefixo(jid, getPrefix) {
  try {
    const prefixo = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
    return typeof prefixo === 'string' && prefixo.trim() ? prefixo.trim() : '!';
  } catch (error) {
    return '!';
  }
}

function limparTituloMenu(valor) {
  return String(valor ?? '').replace(/\*/g, '')
    .replace(/[╔╭╚╰║│┃═━┏┓┗┛]/gu, ' ').replace(/\s+/g, ' ').trim();
}

function extrairEmojiInicial(texto) {
  const correspondencia = String(texto || '').match(/^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)\s*/u);
  return correspondencia
    ? { emoji: correspondencia[1], texto: String(texto).slice(correspondencia[0].length).trim() }
    : { emoji: '', texto: String(texto || '').trim() };
}

function obterIconeMenu(titulo) {
  const texto = String(titulo || '').toLocaleUpperCase('pt-BR');
  const correspondencias = [
    [/PRINCIPAL/u, '🌺'], [/JOGOS|DIVERSÃO|BRINCADEIRAS/u, '🎮'],
    [/UTILIDADES/u, '🔧'], [/DOWNLOAD/u, '📥'],
    [/ADMINISTRAÇÃO|ADMINISTRACAO|ADMINISTRATIVO/u, '🛡️'],
    [/FIGURINHAS|EFEITOS|ALTERADORES/u, '🎨'], [/CASAL|RELACIONAMENTO/u, '❤️'],
    [/FILHOS/u, '👶'], [/TICO VIP|VIP/u, '👑'], [/ANIVERSÁRIO|ANIVERSARIO/u, '🎂'],
    [/FUTEBOL/u, '⚽'], [/PRATA|ECONOMIA/u, '💰'], [/PERSONAGEN|PETS/u, '🐾'],
    [/MEDIEVAL/u, '🏰'], [/MARKETPLACE|MERCADO/u, '🛒'],
    [/TRABALHO|EMPREGO/u, '💼'], [/MORSE|TEXTO/u, '🌐'], [/ROUBO/u, '🎭'],
    [/SEGURANÇA/u, '🔐'], [/PPP|PEGA.*PENSA/u, '💘'],
  ];
  const encontrado = correspondencias.find(([padrao]) => padrao.test(texto));
  return encontrado ? encontrado[1] : '📋';
}

function formatarTituloMenuComandos(titulo) {
  const limpo = limparTituloMenu(titulo);
  const { emoji: emojiOriginal, texto } = extrairEmojiInicial(limpo);
  const emoji = emojiOriginal || obterIconeMenu(texto);
  const linhaTitulo = '┋✦﹝' + emoji + ' ' + texto + '﹞';
  return criarMolduraMenu(linhaTitulo, true) + '\n' + linhaTitulo + '\n' + criarMolduraMenu(linhaTitulo, false);
}

function ehTituloSecao(linha) {
  const texto = String(linha ?? '').trim();
  if (!texto) return false;
  if (/^(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*)?\*[^*]{3,}\*$/u.test(texto)) return true;
  const semEmoji = extrairEmojiInicial(texto).texto;
  const semMarcacao = semEmoji.replace(/[*_]/g, '').trim();
  const letras = semMarcacao.replace(/[^\p{L}\p{N}]/gu, '');
  return letras.length >= 4 && letras === letras.toLocaleUpperCase('pt-BR') && !/[.!?]/u.test(semMarcacao);
}

function formatarTituloSecao(linha) {
  const bruto = String(linha || '').trim().replace(/\*/g, '').replace(/^_+|_+$/g, '');
  const { emoji: emojiOriginal, texto } = extrairEmojiInicial(bruto);
  const emoji = emojiOriginal || obterIconeMenu(texto);
  return '┋✦ ' + emoji + ' ' + texto + ' ✦';
}

function normalizarComando(linha) {
  return String(linha || '').trim().replace(/^(?:▸|[-*])\s*/u, '').replace(/[*_]/g, '').trim();
}

function ehPrefixo(valor) {
  return typeof valor === 'string' && valor.length === 1 && PREFIXOS_VALIDOS.includes(valor);
}

function separarComandos(linha) {
  const texto = normalizarComando(linha);
  const prefixo = texto[0];
  const proximo = texto.slice(1).trimStart()[0] || '';
  if (!ehPrefixo(prefixo) || !/[\p{L}\p{N}<]/u.test(proximo)) return null;

  let comandosParte = texto;
  let aliases = [];
  const aliasMatch = comandosParte.match(/\((?:alias(?:es)?|atalho(?:s)?):\s*([^)]+)\)/iu);
  if (aliasMatch) {
    aliases = aliasMatch[1].split(/[,;]\s*/u).map(item => item.trim()).filter(Boolean);
    comandosParte = comandosParte.replace(aliasMatch[0], '').trim();
  }
  const separadorDescricao = comandosParte.search(/\s+[—–]\s+|\s+-\s+/u);
  if (separadorDescricao >= 0) comandosParte = comandosParte.slice(0, separadorDescricao).trim();

  const comandos = comandosParte.split(/\s+\/\s+(?=[!#.,/+])/u).map(item => item.trim()).filter(Boolean);
  const saida = comandos.filter(comando => ehPrefixo(comando[0]));
  const argumentosOriginais = (comandos[0] || '').trim().split(/\s+/u).slice(1).join(' ');
  for (const alias of aliases) {
    const nome = alias.replace(/^[\/!#.,+]/u, '').trim();
    if (/^[\p{L}\p{N}_-]+$/u.test(nome)) {
      saida.push(prefixo + nome + (argumentosOriginais ? ' ' + argumentosOriginais : ''));
    }
  }
  return saida.length ? saida : null;
}

function obterTituloECorpo(linhas, tituloInformado) {
  if (tituloInformado) {
    let inicio = 0;
    while (inicio < linhas.length && !linhas[inicio].trim()) inicio++;
    if (/^[╔╭].*[╗╮]$/u.test(linhas[inicio]?.trim() || '')) inicio += 3;
    return { titulo: limparTituloMenu(tituloInformado), corpo: linhas.slice(inicio) };
  }
  const indiceTitulo = linhas.findIndex((linha, indice) => {
    if (indice > 8) return false;
    const texto = linha.trim();
    if (!texto || /^[╔╭╚╰].*[╗╮╝]$/u.test(texto) || /^🔥\s*Tico\s*🔥$/iu.test(texto)) return false;
    return /\bMENU\b|CENTRAL DE|CENTRAL DO|SISTEMA DE PRATA|LOJA DE|MARKETPLACE|FUTEBOL|COMO FUNCIONA|TICO PETS|TICO VIP|BRINCADEIRAS|PPP\s*[—-]/iu.test(texto);
  });
  if (indiceTitulo >= 0) {
    return { titulo: limparTituloMenu(linhas[indiceTitulo]), corpo: linhas.slice(indiceTitulo + 1) };
  }
  let corpo = linhas.slice();
  while (corpo.length && (!corpo[0].trim() || /^[╔╭].*[╗╮]$/u.test(corpo[0].trim()))) corpo.shift();
  if (/^🔥\s*Tico\s*🔥$/iu.test(corpo[0]?.trim() || '')) corpo.shift();
  return { titulo: 'MENU PRINCIPAL', corpo };
}

/** Formato compacto oficial reservado aos índices textuais de comandos. */
function decorarMenuComandos(texto, tituloInformado = '') {
  const linhas = String(texto ?? '').replace(/\r/g, '').split('\n');
  const { titulo, corpo } = obterTituloECorpo(linhas, tituloInformado);
  const saida = [formatarTituloMenuComandos(titulo), '┋'];

  function adicionarSeparador() {
    if (saida[saida.length - 1] !== '┋') saida.push('┋');
  }
  function adicionarSecao(linha) {
    adicionarSeparador();
    const tituloSecao = formatarTituloSecao(linha);
    saida.push(
      criarMolduraMenu(tituloSecao, true),
      tituloSecao,
      criarMolduraMenu(tituloSecao, false),
    );
  }

  for (const linhaOriginal of corpo) {
    const textoLinha = String(linhaOriginal || '').trim();
    if (!textoLinha) {
      adicionarSeparador();
      continue;
    }
    if (/^[╔╭╚╰].*[╗╮╝]$/u.test(textoLinha) || /^│.*│$/u.test(textoLinha) ||
        /^🔥\s*Tico\s*🔥$/iu.test(textoLinha) || /^━{6,}$/u.test(textoLinha) || /^═{6,}$/u.test(textoLinha)) continue;
    if (ehTituloSecao(textoLinha)) {
      adicionarSecao(textoLinha);
      continue;
    }
    const comandos = separarComandos(textoLinha);
    if (comandos) {
      for (const comando of comandos) saida.push('┋⟡ ' + comando);
      continue;
    }
    if (/^[•●]\s*/u.test(textoLinha)) {
      const item = textoLinha.replace(/^[•●]\s*/u, '').trim();
      if (item) saida.push('┋• ' + item.replace(/\*/g, ''));
      continue;
    }
    if (/^▸\s+/u.test(textoLinha) && /(?:R\$|\bPratas?\b|\*\d[\d.,]*\*)/iu.test(textoLinha)) {
      const item = textoLinha.replace(/^▸\s*/u, '').replace(/\*/g, '');
      const itemSemDetalhe = item.split(/\s+[—–]\s+/u).slice(0, 2).join(' — ').trim();
      if (itemSemDetalhe) saida.push('┋• ' + itemSemDetalhe);
    }
  }
  while (saida[saida.length - 1] === '┋') saida.pop();
  return saida.join('\n');
}

// Formatação de cartões informativos e resultados não relacionados a índices de comandos.
// Mantém a apresentação genérica utilizada por cobranças, lojas e cartões do sistema.
function decorarMenuTico(texto, tituloInformado = '') {
  const linhasOriginais = String(texto ?? '').replace(/\r/g, '').split('\n');
  let titulo = limparTituloMenu(tituloInformado);
  let inicioCorpo = 0;

  while (inicioCorpo < linhasOriginais.length && !linhasOriginais[inicioCorpo].trim()) inicioCorpo++;

  if (!titulo) {
    const limiteBusca = Math.min(linhasOriginais.length, inicioCorpo + 7);
    const indiceTitulo = linhasOriginais.slice(inicioCorpo, limiteBusca).findIndex(linha =>
      /\bMENU\b|CENTRAL DE|CENTRAL DO|COMO FUNCIONAM|COMO FUNCIONA|SISTEMA DE PRATA|MARKETPLACE|BRINCADEIRAS|LOJA DE|FUTEBOL|TICO VIP|GUIA MEDIEVAL|PERSONAGENS/iu.test(linha)
    );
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
    while (inicioCorpo < linhasOriginais.length && !linhasOriginais[inicioCorpo].trim()) inicioCorpo++;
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
  const formatarTituloLegacy = valor => {
    const partes = String(valor || '').match(/^(\S{1,4})\s+(.+)$/u);
    const temIconeInicial = partes && /\p{Extended_Pictographic}/u.test(partes[1]);
    const icone = temIconeInicial ? partes[1] : obterIconeMenu(valor);
    const nome = temIconeInicial ? partes[2] : valor;
    return icone + ' *' + nome + '*';
  };
  const saida = ehMenuPPP
    ? ['🔥 *TICO*', divisor, '', formatarTituloLegacy(titulo), divisor, '']
    : ['╔══════════════════════╗', '       🔥 Tico 🔥', '╚══════════════════════╝', '', formatarTituloLegacy(titulo), divisor, ''];

  for (const linha of corpo) {
    const t = linha.trim();
    if (!t) {
      if (saida[saida.length - 1] !== '') saida.push('');
      continue;
    }
    if (/^━{6,}$/u.test(t) || /^═{6,}$/u.test(t)) continue;
    if (ehTituloSecao(t)) {
      while (saida[saida.length - 1] === '') saida.pop();
      if (saida[saida.length - 1] !== divisor) saida.push('', divisor);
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

async function enviarMenu(sock, msg, jid, texto, titulo) {
  if (!sock || typeof sock.sendMessage !== 'function') throw new TypeError('[menus] sock.sendMessage não está disponível.');
  if (typeof jid !== 'string' || !jid.trim()) throw new TypeError('[menus] JID de destino inválido.');
  await sock.sendMessage(jid, { text: decorarMenuTico(texto, titulo) }, msg ? { quoted: msg } : {});
}

async function enviarMenuComandos(sock, msg, jid, texto, titulo) {
  if (!sock || typeof sock.sendMessage !== 'function') throw new TypeError('[menus] sock.sendMessage não está disponível.');
  if (typeof jid !== 'string' || !jid.trim()) throw new TypeError('[menus] JID de destino inválido.');
  await sock.sendMessage(jid, { text: decorarMenuComandos(texto, titulo) }, msg ? { quoted: msg } : {});
}

module.exports = { obterPrefixo, enviarMenu, enviarMenuComandos, decorarMenuTico, decorarMenuComandos, criarMolduraMenu };
