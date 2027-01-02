'use strict';

const PREFIXOS_VALIDOS = '!#./,+';
const { getPrefix: obterPrefixoDoSistema } = require('../../utils/persistence');
const {
  criarMolduraMenu,
  formatarCabecalhoMenu,
  formatarTextoComBarraLateral,
} = require('../../services/tico-messages/formatting');

function obterPrefixoAtivo(jid) {
  try {
    const prefixo = obterPrefixoDoSistema(jid);
    return typeof prefixo === 'string' && [...prefixo].length === 1 ? prefixo : '!';
  } catch {
    return '!';
  }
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
  return formatarCabecalhoMenu(texto, { icone: emoji, tipo: 'principal' });
}

function limparMarcadorLateralMenu(linha) {
  return String(linha ?? '').trim().replace(/^┋\s*/u, '').trim();
}

function possuiPrefixoConfigurado(texto, prefixoEsperado) {
  return typeof prefixoEsperado === 'string' &&
    [...prefixoEsperado].length === 1 &&
    String(texto ?? '').startsWith(prefixoEsperado);
}

function removerMarcadorItemMenu(linha, prefixoEsperado = '') {
  const texto = limparMarcadorLateralMenu(linha);
  if (obterPrefixoLinhaComando(texto, prefixoEsperado)) return texto;
  return texto.replace(/^(?:▸|[•●])\s*/u, '').trim();
}

function obterPrefixoLinhaComando(texto, prefixoEsperado = '') {
  const valor = String(texto ?? '').trim();
  const prefixo = possuiPrefixoConfigurado(valor, prefixoEsperado)
    ? prefixoEsperado
    : Array.from(valor)[0] || '';
  if (!prefixo || (prefixo !== prefixoEsperado && !ehPrefixo(prefixo))) return '';

  // O parser do roteador exige que o nome do comando venha imediatamente após o prefixo.
  // Não remover espaços aqui evita confundir marcadores como "• item" com comandos.
  // Um asterisco fechado continua sendo negrito de título, não um prefixo de comando.
  if (prefixo === '*' && valor.length > 2 && valor.endsWith('*')) return '';
  const restante = valor.slice(prefixo.length);
  const proximo = Array.from(restante)[0] || '';
  return /[\p{L}\p{N}<]/u.test(proximo) ? prefixo : '';
}

function ehTituloSecao(linha, prefixoEsperado = '') {
  const texto = limparMarcadorLateralMenu(linha);
  if (!texto) return false;

  // As linhas antigas podem trazer a barra lateral e o marcador antes do conteúdo.
  // O prefixo configurado tem prioridade sobre marcadores visuais como •, ▸ ou *.
  const conteudo = removerMarcadorItemMenu(texto, prefixoEsperado);
  if (obterPrefixoLinhaComando(conteudo, prefixoEsperado)) return false;
  if (/^(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*)?\*[^*]{3,}\*$/u.test(conteudo)) return true;
  const semEmoji = extrairEmojiInicial(conteudo).texto;
  const semMarcacao = semEmoji.replace(/[*_]/g, '').trim();
  const letras = semMarcacao.replace(/[^\p{L}\p{N}]/gu, '');
  return letras.length >= 4 && letras === letras.toLocaleUpperCase('pt-BR') && !/[.!?]/u.test(semMarcacao);
}

function formatarTituloSecao(linha, prefixoEsperado = '') {
  const bruto = removerMarcadorItemMenu(linha, prefixoEsperado).replace(/\*/g, '').replace(/^_+|_+$/g, '');
  const { emoji: emojiOriginal, texto } = extrairEmojiInicial(bruto);
  const emoji = emojiOriginal || obterIconeMenu(texto);
  return formatarCabecalhoMenu(texto, { icone: emoji, tipo: 'secao' });
}

function normalizarComando(linha, prefixoEsperado = '') {
  const texto = limparMarcadorLateralMenu(linha);
  const possuiPrefixo = possuiPrefixoConfigurado(texto, prefixoEsperado);
  const semMarcador = possuiPrefixo
    ? texto
    : texto.replace(/^(?:▸|[•●]|[-*])\s*/u, '');
  if (possuiPrefixo) {
    return prefixoEsperado + semMarcador.slice(prefixoEsperado.length).replace(/\*/g, '').trim();
  }
  return semMarcador.replace(/\*/g, '').trim();
}

function ehPrefixo(valor) {
  return typeof valor === 'string' && valor.length === 1 && PREFIXOS_VALIDOS.includes(valor);
}

function separarComandos(linha, prefixoEsperado = '') {
  const texto = normalizarComando(linha, prefixoEsperado);
  const prefixo = obterPrefixoLinhaComando(texto, prefixoEsperado);
  if (!prefixo) return null;

  let comandosParte = texto;
  let aliases = [];
  const aliasMatch = comandosParte.match(/\((?:alias(?:es)?|atalho(?:s)?):\s*([^)]+)\)/iu);
  if (aliasMatch) {
    aliases = aliasMatch[1].split(/[,;]\s*/u).map(item => item.trim()).filter(Boolean);
    comandosParte = comandosParte.replace(aliasMatch[0], '').trim();
  }
  const separadorDescricao = comandosParte.search(/\s+[—–]\s+|\s+-\s+/u);
  if (separadorDescricao >= 0) comandosParte = comandosParte.slice(0, separadorDescricao).trim();

  // A barra separa aliases somente quando o trecho seguinte inicia outro comando.
  // Uma barra em argumentos, como "pacote / autor", faz parte da sintaxe.
  const comandos = [];
  for (const parte of comandosParte.split(/\s+\/\s+/u).map(item => item.trim()).filter(Boolean)) {
    if (!comandos.length || obterPrefixoLinhaComando(parte, prefixoEsperado)) comandos.push(parte);
    else comandos[comandos.length - 1] += ' / ' + parte;
  }
  const saida = comandos.filter(comando =>
    prefixoEsperado && comando.startsWith(prefixoEsperado)
      ? true
      : ehPrefixo(Array.from(comando)[0] || '')
  );
  const argumentosOriginais = (comandos[0] || '').slice(prefixo.length).trim().split(/\s+/u).slice(1).join(' ');
  for (const alias of aliases) {
    const nome = (prefixoEsperado && alias.startsWith(prefixoEsperado)
      ? alias.slice(prefixoEsperado.length)
      : alias.replace(/^[\/!#.,+]/u, '')).trim();
    if (/^[\p{L}\p{N}_-]+$/u.test(nome)) {
      saida.push(prefixo + nome + (argumentosOriginais ? ' ' + argumentosOriginais : ''));
    }
  }
  return saida.length ? saida : null;
}

/** Remove descricoes junto a comandos em menus interativos, sem alterar avisos.
 * Usa o mesmo parser dos menus textuais para reconhecer argumentos e aliases.
 */
function compactarLinhasComandos(linhas, prefixoEsperado = '') {
  return linhas.flatMap(linha => {
    if (ehTituloSecao(linha, prefixoEsperado)) return [linha];
    const comandos = separarComandos(linha, prefixoEsperado);
    return comandos ? comandos.map(comando => '\u25b8 ' + comando) : [linha];
  });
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
function decorarMenuComandos(texto, tituloInformado = '', prefixoEsperado = '') {
  const linhas = String(texto ?? '').replace(/\r/g, '').split('\n');
  const { titulo, corpo } = obterTituloECorpo(linhas, tituloInformado);
  const saida = [...formatarTituloMenuComandos(titulo).split(/\r?\n/u), '┋'];

  function adicionarSeparador() {
    if (saida[saida.length - 1] !== '┋') saida.push('┋');
  }
  function adicionarSecao(linha) {
    adicionarSeparador();
    saida.push(...formatarTituloSecao(linha, prefixoEsperado).split(/\r?\n/u));
  }

  for (const linhaOriginal of corpo) {
    const textoLinha = limparMarcadorLateralMenu(linhaOriginal);
    if (!textoLinha) {
      adicionarSeparador();
      continue;
    }
    if (/^[╔╭╚╰].*[╗╮╝]$/u.test(textoLinha) || /^│.*│$/u.test(textoLinha) ||
        /^🔥\s*Tico\s*🔥$/iu.test(textoLinha) || /^━{6,}$/u.test(textoLinha) || /^═{6,}$/u.test(textoLinha)) continue;
    if (ehTituloSecao(textoLinha, prefixoEsperado)) {
      adicionarSecao(textoLinha, prefixoEsperado);
      continue;
    }
    const comandos = separarComandos(textoLinha, prefixoEsperado);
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

// Formata qualquer menu textual com a mesma moldura principal e de secções.
function decorarMenuTico(texto, tituloInformado = '', prefixoEsperado = '') {
  const linhas = String(texto ?? '').replace(/\r/g, '').split('\n');
  const { titulo, corpo } = obterTituloECorpo(linhas, tituloInformado);
  const tituloFinal = limparTituloMenu(titulo || 'MENU PRINCIPAL');
  const saida = [...formatarTituloMenuComandos(tituloFinal).split('\n'), '┋'];

  function adicionarSeparador() {
    if (saida[saida.length - 1] !== '┋') saida.push('┋');
  }

  function adicionarSecao(linha) {
    adicionarSeparador();
    saida.push(...formatarTituloSecao(linha, prefixoEsperado).split('\n'));
  }

  for (const linhaOriginal of corpo) {
    const linha = limparMarcadorLateralMenu(linhaOriginal);
    if (!linha) {
      adicionarSeparador();
      continue;
    }

    if (/^[╔╭╚╰].*[╗╮╝]$/u.test(linha) ||
        /^│.*│$/u.test(linha) ||
        /^🔥\s*Tico\s*🔥$/iu.test(linha) ||
        /^━{6,}$/u.test(linha) ||
        /^═{6,}$/u.test(linha)) continue;

    if (ehTituloSecao(linha, prefixoEsperado)) {
      adicionarSecao(linha);
      continue;
    }

    if (obterPrefixoLinhaComando(linha, prefixoEsperado)) {
      saida.push(...formatarTextoComBarraLateral(linha, '┋⟡ '));
      continue;
    }

    if (/^▸\s*/u.test(linha)) {
      const item = linha.replace(/^▸\s*/u, '').trim();
      const tipoItem = obterPrefixoLinhaComando(item, prefixoEsperado) ? '┋⟡ ' : '┋• ';
      saida.push(...formatarTextoComBarraLateral(item, tipoItem));
      continue;
    }

    if (/^[•●]\s*/u.test(linha)) {
      const item = linha.replace(/^[•●]\s*/u, '').trim();
      const tipoItem = obterPrefixoLinhaComando(item, prefixoEsperado) ? '┋⟡ ' : '┋• ';
      saida.push(...formatarTextoComBarraLateral(item, tipoItem));
      continue;
    }

    saida.push(...formatarTextoComBarraLateral(linha, '┋  '));
  }

  while (saida[saida.length - 1] === '┋') saida.pop();
  return saida.join('\n');
}

async function enviarMenu(sock, msg, jid, texto, titulo) {
  if (!sock || typeof sock.sendMessage !== 'function') throw new TypeError('[menus] sock.sendMessage não está disponível.');
  if (typeof jid !== 'string' || !jid.trim()) throw new TypeError('[menus] JID de destino inválido.');
  const prefixoEsperado = obterPrefixoAtivo(jid);
  await sock.sendMessage(jid, { text: decorarMenuTico(texto, titulo, prefixoEsperado) }, msg ? { quoted: msg } : {});
}

async function enviarMenuComandos(sock, msg, jid, texto, titulo) {
  if (!sock || typeof sock.sendMessage !== 'function') throw new TypeError('[menus] sock.sendMessage não está disponível.');
  if (typeof jid !== 'string' || !jid.trim()) throw new TypeError('[menus] JID de destino inválido.');
  const prefixoEsperado = obterPrefixoAtivo(jid);
  await sock.sendMessage(jid, { text: decorarMenuComandos(texto, titulo, prefixoEsperado) }, msg ? { quoted: msg } : {});
}

module.exports = { obterPrefixo, enviarMenu, enviarMenuComandos, decorarMenuTico, decorarMenuComandos, compactarLinhasComandos, criarMolduraMenu };
