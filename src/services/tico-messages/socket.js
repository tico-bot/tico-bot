'use strict';

const CABECALHO_TICO = [
  '╔══════════════════════╗',
  '       🔥 Tico 🔥',
  '╚══════════════════════╝',
].join('\n');

const DIVISOR_TICO = '━━━━━━━━━━━━━━━━━━━━━━━━';
const {
  formatarMensagemGeral,
  jaEstaFormatada,
  devePreservarConteudoOriginal,
  compactarCabecalhoCartaoTico,
  compactarMolduraCabecalhoOrnamentadaCartaoTico,
  compactarEstruturaCartaoTico,
} = require('./formatting');

const socketsDecorados = new WeakMap();
const socketsOriginais = new WeakMap();

const EMOJI_INICIAL = '(\\p{Extended_Pictographic}(?:\\uFE0F|\\u200D\\p{Extended_Pictographic})*\\s*)?';
const EMOJI_FINAL = '(?:\\s*\\p{Extended_Pictographic}(?:\\uFE0F|\\u200D\\p{Extended_Pictographic})*)*';
const CARACTERES_LINHA = '─━═╍┄┅┈┉╌╴╶╸╺＿_-';

function montarCartaoTico(conteudo) {
  const corpo = String(conteudo ?? '').trim();
  if (!corpo) return '';
  if (jaEstaFormatada(corpo)) return corpo;

  const itens = corpo.split(/\r?\n/u).map(limparLinha).filter(Boolean);
  const saida = [];

  for (const item of itens) {
    if (item.tipo === 'vazio') {
      if (saida.length && saida[saida.length - 1] !== '') saida.push('');
      continue;
    }

    // Divisórias antigas deixam de ser acrescentadas automaticamente.
    // O título da secção continua presente, sem a moldura repetitiva.
    if (item.tipo === 'divisor') continue;

    const secao = item.tipo === 'titulo'
      ? (analisarTitulo(item.texto) || { rotulo: '*' + item.texto + '*' })
      : analisarTitulo(item.texto);

    saida.push(secao?.rotulo || item.texto);
  }

  while (saida[saida.length - 1] === '') saida.pop();
  return saida.join('\n');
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

function ehTituloGenericoTico(texto) {
  const normalizado = String(texto ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLocaleUpperCase('pt-BR');

  return normalizado === 'MENSAGEM DO TICO';
}

function limparLinha(linha) {
  let texto = String(linha ?? '').replace(/\s+$/u, '');
  const aparado = texto.trim();

  if (!aparado) return { tipo: 'vazio', texto: '' };
  if (/^🔥\s*Tico\s*🔥$/iu.test(aparado)) return null;
  if (ehTituloGenericoTico(aparado)) return null;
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
 * Aplica o padrão visual geral sem duplicar mensagens já ornamentadas.
 * Cartões antigos são normalizados antes de receber a nova identidade visual.
 */
function formatarMensagemCargoAdmin(texto) {
  const linhas = String(texto ?? '').trim().split(/\r?\n/u);
  const tituloOriginal = String(linhas.shift() ?? '').trim();

  const configuracoes = {
    '👑 *NOVO ADMINISTRADOR*': {
      titulo: '👑 NOVO ADMIN',
      molduraSuperior: '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┓',
      molduraInferior: '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┛',
      separador: '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    },
    '🛡️ *CARGO DE ADMINISTRADOR REMOVIDO*': {
      titulo: '🛡️ ADMIN REMOVIDO',
      molduraSuperior: '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┓',
      molduraInferior: '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┛',
      separador: '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    },
  };

  const configuracao = configuracoes[tituloOriginal];
  if (!configuracao) return null;

  while (linhas.length && !linhas[0].trim()) linhas.shift();
  while (linhas.length && !linhas[linhas.length - 1].trim()) linhas.pop();

  const corpo = [];
  for (const linha of linhas) {
    const conteudo = String(linha ?? '').trim();
    if (!conteudo) {
      if (corpo.length && corpo[corpo.length - 1] !== '┋') corpo.push('┋');
      continue;
    }
    corpo.push('┋• ' + conteudo.replace(/^(?:┋•\s*|•\s*)/u, ''));
  }

  return [
    configuracao.molduraSuperior,
    '┋✦ ' + configuracao.titulo + ' ✦',
    configuracao.molduraInferior,
    ...corpo,
    configuracao.separador,
  ].join('\n');
}

function formatarSaidaTicoBase(texto) {
  const mensagemCargo = formatarMensagemCargoAdmin(texto);
  if (mensagemCargo) return mensagemCargo;

  const original = String(texto ?? '').trim();
  if (devePreservarConteudoOriginal(original)) return original;

  const entradaJaFormatada = jaEstaFormatada(original);
  const linhasOriginais = original.split(/\r?\n/u);
  const tituloFormatado = linhasOriginais[1]?.match(/^┋✦\s(.+?)\s✦$/u)?.[1]?.trim() || null;
  // Menus, feedbacks e formatos próprios já reconhecidos continuam intactos.
  // Cartões ornamentados comuns, porém, também passam pela compactação global.
  if (entradaJaFormatada && !tituloFormatado) return original;

  const primeiraLinha = (entradaJaFormatada ? tituloFormatado : linhasOriginais[0])?.trim();
  const tituloNormalizado = primeiraLinha
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleUpperCase('pt-BR');
  const compactarFiltrosConteudo = /\bANTI[- ]?(?:PALAVRAO|VIDEO|IMAGEM|IMG|AUDIO|DOCUMENTO|DOC|CONTATO|STICKER|FIGURINHA|LOCALIZACAO|LOC|CATALOGO|LINK(?:\s+DE\s+GRUPOS)?|FLOOD|STATUS(?:\s+DO\s+GRUPO)?)\b/u
    .test(tituloNormalizado);
  const compactarAdocao =
    /\bADOCAO\b|\bLICENCA PARENTAL\b|\bAGUARDANDO A PESSOA MARCADA\b|\bLIMITE DA FAMILIA ATINGIDO\b/u
      .test(tituloNormalizado);
  const compactarAvisoAcesso = /^⚠\uFE0F?\s*MODO GRATIS$/u.test(tituloNormalizado);
  const compactarQuiz = /\bHOJE TEM PREMIACAO DE QUIZ\b/u.test(tituloNormalizado);
  const compactarPremiacaoDiariaQuiz = /\bPREMIACAO DIARIA DE QUIZ\b/u.test(tituloNormalizado);
  const tituloSemDecoracao = tituloNormalizado.replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/gu, ' ').trim();
  const compactarEmpregos = tituloSemDecoracao === 'EMPREGOS';
  const compactarCLT = /^💼\s*\*?CLT\s*[·•]/u.test(primeiraLinha);
  const compactarResultadoSelecao = /\bRESULTADO DA SELECAO\b/u.test(tituloNormalizado);
  const compactarFamilia =
    /\b(?:FILHOS?|FAMILIA|BRINCOU|BEBE NASCEU|NASCIMENTO|RELACIONAMENTO NECESSARIO|AGUARDE UM POUCO|DESSA VEZ NAO DEU CERTO|QUASE LA|NAO FOI DESTA VEZ|TUDO CERTO|SALDO INSUFICIENTE|NOME INVALIDO|NOME MUITO LONGO|NOME ATUALIZADO|COMO RENOMEAR|ESCOLHA QUAL FILHO RENOMEAR|NUMERO INVALIDO|NAO FOI POSSIVEL COMPRAR O REMEDIO|NAO FOI POSSIVEL RENOMEAR|NENHUM CUIDADO DISPONIVEL)\b/u
      .test(tituloNormalizado);
  const normalizado = entradaJaFormatada ? original : montarCartaoTico(original);
  // Cabeçalhos de categoria são exclusivos dos menus; respostas de comandos
  // mantêm apenas o cartão com o título específico da mensagem.
  const formatado = entradaJaFormatada
    ? normalizado
    : formatarMensagemGeral(normalizado, { incluirCabecalhoCategoria: false });
  if (compactarFiltrosConteudo || compactarEmpregos || compactarCLT || compactarResultadoSelecao) {
    return compactarMolduraCabecalhoOrnamentadaCartaoTico(formatado);
  }
  if (compactarPremiacaoDiariaQuiz) {
    const linhas = formatado.split(/\r?\n/u);
    linhas[0] = '┏┉┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┓';
    linhas[2] = '┗┉┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┛';
    return linhas.join('\n');
  }
  if (compactarQuiz) {
    const compacto = compactarCabecalhoCartaoTico(formatado);
    const linhas = compacto.split(/\r?\n/u);
    linhas[linhas.length - 1] = '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━';
    return linhas.join('\n');
  }
  if (compactarAvisoAcesso || compactarFamilia) {
    return compactarCabecalhoCartaoTico(formatado);
  }
  if (!compactarAdocao) return compactarMolduraCabecalhoOrnamentadaCartaoTico(formatado);

  const compacto = compactarCabecalhoCartaoTico(formatado);
  if (tituloNormalizado === 'O CASAL APROVOU A ADOCAO') {
    const linhas = compacto.split(/\r?\n/u);
    linhas[0] = linhas[0].replace(/^┏━ /u, '┏━  ');
    linhas[linhas.length - 1] += '━';
    return linhas.join('\n');
  }
  return compacto;
}

function formatarSaidaTico(texto) {
  return compactarEstruturaCartaoTico(formatarSaidaTicoBase(texto));
}

/**
 * Formata texto e legenda sem perder os metadados de envio do WhatsApp.
 */
function enviarMensagemTico(sock, jid, conteudo, opcoes) {
  if (!conteudo || typeof conteudo !== 'object' || Array.isArray(conteudo)) {
    return sock.sendMessage(jid, conteudo, opcoes);
  }

  const payload = { ...conteudo };
  // Metadados de figurinhas são transportados por símbolos não enumeráveis.
  // A cópia por spread perde esses campos e remove, por exemplo, o crédito "Feito por".
  for (const simbolo of Object.getOwnPropertySymbols(conteudo)) {
    const descriptor = Object.getOwnPropertyDescriptor(conteudo, simbolo);
    if (descriptor) Object.defineProperty(payload, simbolo, descriptor);
  }
  if (typeof payload.text === 'string') payload.text = formatarSaidaTico(payload.text);
  if (typeof payload.caption === 'string') payload.caption = formatarSaidaTico(payload.caption);
  return sock.sendMessage(jid, payload, opcoes);
}

/**
 * Envia uma mensagem sem aplicar a normalização visual global.
 * Útil para respostas com identidade própria, como o resultado antigo do /play.
 */
function enviarMensagemSemCartao(sock, jid, conteudo, opcoes) {
  const original = socketsOriginais.get(sock) || sock;
  if (!conteudo || typeof conteudo !== 'object' || Array.isArray(conteudo)) {
    return original.sendMessage(jid, conteudo, opcoes);
  }
  // Não decora mensagens que pediram explicitamente o envio sem cartão.
  // Somente limita molduras oficiais já existentes, mantendo os demais campos.
  const text = typeof conteudo.text === 'string' ? compactarEstruturaCartaoTico(conteudo.text) : conteudo.text;
  const caption = typeof conteudo.caption === 'string' ? compactarEstruturaCartaoTico(conteudo.caption) : conteudo.caption;
  if (text === conteudo.text && caption === conteudo.caption) return original.sendMessage(jid, conteudo, opcoes);
  const descritores = Object.getOwnPropertyDescriptors(conteudo);
  for (const [campo, valor] of [['text', text], ['caption', caption]]) {
    if (valor === conteudo[campo]) continue;
    const { enumerable = true, configurable = true, writable = true } = descritores[campo] || {};
    descritores[campo] = { enumerable, configurable, writable, value: valor };
  }
  return original.sendMessage(jid, Object.create(Object.getPrototypeOf(conteudo), descritores), opcoes);
}

/**
 * Decora o socket uma única vez, para limpar molduras antigas sem acrescentar
 * uma marcação repetitiva a cada mensagem.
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
  socketsOriginais.set(decorado, sock);
  return decorado;
}

module.exports = {
  CABECALHO_TICO,
  DIVISOR_TICO,
  montarCartaoTico,
  formatarSaidaTico,
  enviarMensagemTico,
  enviarMensagemSemCartao,
  envolverSocketTico,
};
