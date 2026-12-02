'use strict';

const CABECALHO_TICO = [
  '╔══════════════════════╗',
  '       🔥 Tico 🔥',
  '╚══════════════════════╝',
].join('\n');

const DIVISOR_TICO = '━━━━━━━━━━━━━━━━━━━━━━━━';
const socketsDecorados = new WeakMap();

const EMOJI_INICIAL = '(\\p{Extended_Pictographic}(?:\\uFE0F|\\u200D\\p{Extended_Pictographic})*\\s*)?';
const EMOJI_FINAL = '(?:\\s*\\p{Extended_Pictographic}(?:\\uFE0F|\\u200D\\p{Extended_Pictographic})*)*';
const CARACTERES_LINHA = '─━═╍┄┅┈┉╌╴╶╸╺＿_-';

function removerAcabamentoFinal(texto) {
  const linhas = String(texto ?? '').split(/\r?\n/u);
  const ehDivisor = linha => /^[━═─＿_╍┄┅┈┉╌-]{6,}$/u.test(linha.trim())
    || /^\+(?:[-=]{3,}\+)+$/u.test(linha.trim());

  while (linhas.length) {
    const ultima = linhas[linhas.length - 1].trim();
    if (!ultima || (/TICO BOT/iu.test(ultima) && /[╭╮╰╯┌┐└┘┏┓┗┛╔╗╚╝]/u.test(ultima)) || ehDivisor(ultima)) {
      linhas.pop();
      continue;
    }
    break;
  }

  return linhas.join('\n').replace(/\s+$/u, '');
}

function extrairTextoDeMoldura(linha) {
  const texto = String(linha ?? '').trim();
  const molduraConhecida = texto.match(
    /^(?:╭━━━〔\s*(.*?)\s*〕━━━╮|┏━━〔\s*(.*?)\s*〕━━┓|┠──〔\s*(.*?)\s*〕──┨)$/u
  );
  if (molduraConhecida) {
    return molduraConhecida.slice(1).find(valor => valor !== undefined);
  }

  const molduraDelimitada = texto.match(
    /^[╭┌╔┏┠+][-─━═╍┄┅┈┉\s]*(?:〔\s*(.*?)\s*〕|\[\s*(.*?)\s*\]|\*\s*(.*?)\s*\*)[-─━═╍┄┅┈┉\s]*[╮┐╗┓┨+]$/u
  );
  if (molduraDelimitada) {
    return molduraDelimitada.slice(1).find(valor => valor !== undefined);
  }

  const molduraComTexto = texto.match(
    /^[╭┌╔┏┠╠+][-─━═╍┄┅┈┉]{2,}\s*(.*?)\s*[-─━═╍┄┅┈┉]{2,}[╮┐╗┓┨╣+]$/u
  );
  return molduraComTexto?.[1]?.trim() || null;
}

function analisarTitulo(linha) {
  let texto = String(linha ?? '').trim();
  if (!texto) return null;

  const moldura = extrairTextoDeMoldura(texto);
  if (moldura !== null) texto = moldura.trim();

  const tituloDecorado = texto.match(
    new RegExp('^' + EMOJI_INICIAL + '[' + CARACTERES_LINHA + ']{2,}\\s*(.+?)\\s*[' + CARACTERES_LINHA + ']{2,}' + EMOJI_FINAL + '$', 'u')
  );
  if (tituloDecorado) {
    const icone = tituloDecorado[1] || '';
    const nome = tituloDecorado[2].trim();
    if (nome.length >= 2 && nome.length <= 90) {
      return { rotulo: icone + '*' + nome + '*', titulo: nome };
    }
  }

  const negrito = texto.match(
    new RegExp('^' + EMOJI_INICIAL + '\\*([^*]{3,90})\\*' + EMOJI_FINAL + '$', 'u')
  );
  if (negrito) {
    return {
      rotulo: (negrito[1] || '') + '*' + negrito[2].trim() + '*',
      titulo: negrito[2].trim(),
    };
  }

  const semEmojis = texto
    .replace(/^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*/u, '')
    .replace(/(?:\s*\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)+$/u, '')
    .trim();
  const letras = semEmojis.replace(/[^\p{L}\p{N}]/gu, '');
  const textoSemPontuacaoFinal = semEmojis.replace(/[.!?…:]+$/u, '').trim();
  if (letras.length >= 4 && letras === letras.toLocaleUpperCase('pt-BR') && !/[.!?]/u.test(textoSemPontuacaoFinal)) {
    const icone = texto.match(/^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*/u)?.[0] || '';
    return { rotulo: icone + '*' + semEmojis + '*', titulo: semEmojis };
  }

  return null;
}

function ehCabecalhoCanonico(texto) {
  if (!texto.startsWith(CABECALHO_TICO)) return false;
  const linhas = texto.split(/\r?\n/u);
  if (linhas[3] !== '' || !linhas[4] || linhas[5]?.trim() !== DIVISOR_TICO) return false;
  if (extrairTextoDeMoldura(linhas[4]) !== null) return false;
  if (linhas.some(linha =>
    /^┃\s?/u.test(linha) ||
    /^┏━━〔/u.test(linha) ||
    /^┠──〔/u.test(linha) ||
    /^╭[─━═]/u.test(linha) ||
    /^\+(?:[-=]{3,}\+)+$/u.test(linha.trim())
  )) return false;
  return Boolean(analisarTitulo(linhas[4]));
}

function limparLinha(linha) {
  let texto = String(linha ?? '').replace(/\s+$/u, '');
  const aparado = texto.trim();

  if (!aparado) return { tipo: 'vazio', texto: '' };
  if (/^🔥\s*Tico\s*🔥$/iu.test(aparado)) return null;
  if (/^╰━━━━━━━━.*TICO BOT.*╯$/iu.test(aparado)) return null;
  if (/^╰━{6,}╯$/u.test(aparado) || /^┗━{6,}┛$/u.test(aparado)) return null;
  if (/TICO BOT/iu.test(aparado) && /[╭╮╰╯┌┐└┘┏┓┗┛╔╗╚╝]/u.test(aparado)) return null;

  const moldura = extrairTextoDeMoldura(aparado);
  if (moldura !== null) {
    if (/TICO BOT/iu.test(moldura)) return null;
    return { tipo: 'titulo', texto: moldura.trim() };
  }

  if (/^[╔╚].*[╗╝]$/u.test(aparado)) return null;
  if (/^[━═─＿_╍┄┅┈┉╌-]{6,}$/u.test(aparado)) return { tipo: 'divisor', texto: '' };
  if (/^\+(?:[-=]{3,}\+)+$/u.test(aparado)) return { tipo: 'divisor', texto: '' };
  if (/^[┏┓┗┛┠┨╭╮╰╯╠╣╦╩╬╤╧╪╔╗╚╝╟╢║╞╡╫═━─│┃┌┐└┘\s]+$/u.test(aparado)) return null;
  if (/^\|[-=]{4,}\|$/u.test(aparado)) return { tipo: 'divisor', texto: '' };
  if (/^┃\s*$/u.test(aparado) || /^│\s*│$/u.test(aparado)) return { tipo: 'vazio', texto: '' };

  // Retira laterais de cartões antigos sem apagar o texto que estava no centro.
  texto = texto
    .replace(/^[┃│║]\s?/u, '')
    .replace(/\s?[┃│║]$/u, '')
    .replace(/^\|\s?/u, '')
    .replace(/\s?\|$/u, '')
    .replace(/^[┣┫┠┨┡┢┏┓┗┛┌┐└┘╟╢╞╡]\s+/u, '')
    .replace(/\s+[┣┫┠┨┡┢┏┓┗┛┌┐└┘╟╢╞╡]$/u, '');

  return { tipo: 'texto', texto };
}

/**
 * Normaliza mensagens no padrão visual do /quiz:
 * cabeçalho, título destacado, divisórias simples e conteúdo sem molduras laterais.
 * Preserva o texto, Markdown, menções, comandos, emojis e dados dinâmicos.
 */
function montarCartaoTico(conteudo) {
  const corpo = String(conteudo ?? '').trim();
  if (ehCabecalhoCanonico(corpo)) return removerAcabamentoFinal(corpo);

  const linhas = corpo ? corpo.split(/\r?\n/u) : ['✨ Esta mensagem foi preparada pelo Tico.'];
  const itens = linhas.map(limparLinha).filter(Boolean);
  while (itens.length && ['vazio', 'divisor'].includes(itens[itens.length - 1].tipo)) {
    itens.pop();
  }

  const indiceTitulo = itens.findIndex(item => item.tipo !== 'vazio' && item.tipo !== 'divisor');
  let titulo = null;
  if (indiceTitulo >= 0) {
    const candidato = itens[indiceTitulo];
    if (candidato.tipo === 'titulo') {
      titulo = analisarTitulo(candidato.texto) || {
        rotulo: '*' + candidato.texto + '*',
        titulo: candidato.texto,
      };
    } else {
      titulo = analisarTitulo(candidato.texto);
    }
  }

  const saida = [
    CABECALHO_TICO,
    '',
    titulo?.rotulo || '📋 *MENSAGEM DO TICO*',
    DIVISOR_TICO,
    '',
  ];

  if (titulo && indiceTitulo >= 0) itens.splice(indiceTitulo, 1);

  for (const item of itens) {
    if (item.tipo === 'vazio') {
      if (saida[saida.length - 1] !== '' && saida[saida.length - 1] !== DIVISOR_TICO) saida.push('');
      continue;
    }

    if (item.tipo === 'divisor') {
      while (saida[saida.length - 1] === '') saida.pop();
      if (saida[saida.length - 1] !== DIVISOR_TICO) saida.push('', DIVISOR_TICO);
      continue;
    }

    const secao = analisarTitulo(item.texto);
    if (secao) {
      while (saida[saida.length - 1] === '') saida.pop();
      if (saida[saida.length - 1] !== DIVISOR_TICO) saida.push('', DIVISOR_TICO);
      saida.push(secao.rotulo);
      continue;
    }

    saida.push(item.texto);
  }

  while (saida[saida.length - 1] === '') saida.pop();
  if (saida[saida.length - 1] === DIVISOR_TICO) saida.pop();
  return saida.join('\n');
}

/**
 * Formata texto e legenda sem perder os metadados de envio do WhatsApp.
 */
function enviarMensagemTico(sock, jid, conteudo, opcoes) {
  if (!conteudo || typeof conteudo !== 'object' || Array.isArray(conteudo)) {
    return sock.sendMessage(jid, conteudo, opcoes);
  }

  const payload = { ...conteudo };
  if (typeof payload.text === 'string') payload.text = montarCartaoTico(payload.text);
  if (typeof payload.caption === 'string') payload.caption = montarCartaoTico(payload.caption);
  return sock.sendMessage(jid, payload, opcoes);
}

/**
 * Decora o socket uma única vez, para que comandos, notificações e tarefas
 * agendadas usem o mesmo padrão visual sem exigir alterações em cada handler.
 */
function envolverSocketTico(sock) {
  if (!sock || typeof sock.sendMessage !== 'function') return sock;
  const existente = socketsDecorados.get(sock);
  if (existente) return existente;

  const decorado = new Proxy(sock, {
    get(target, propriedade) {
      if (propriedade === 'sendMessage') {
        return (jid, conteudo, opcoes) => enviarMensagemTico(target, jid, conteudo, opcoes);
      }
      const valor = Reflect.get(target, propriedade, target);
      return typeof valor === 'function' ? valor.bind(target) : valor;
    },
  });

  socketsDecorados.set(sock, decorado);
  socketsDecorados.set(decorado, decorado);
  return decorado;
}

module.exports = {
  CABECALHO_TICO,
  DIVISOR_TICO,
  montarCartaoTico,
  enviarMensagemTico,
  envolverSocketTico,
};
