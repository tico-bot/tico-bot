'use strict';

const stringWidth = require('string-width');

const MOLDURA_SUPERIOR = '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┓';
const MOLDURA_INFERIOR = '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┛';
const SEPARADOR = '┋━━━━━━━━━━━━━━━━━━━━';

const CATEGORIAS = [
  { categoria: 'PAGAMENTOS', icone: '💳', padrao: /\b(?:pix|pagamento|pagamentos|dep[oó]sito|cobran[cç]a|fatura|plano|assinatura|saldo insuficiente)\b/iu },
  { categoria: 'MODERAÇÃO', icone: '🛡️', padrao: /\b(?:banir|banido|banimento|mutar|mutado|advert[eê]ncia|aviso|warn|antilink|anti-link|modera[cç][aã]o|permiss[aã]o|administrador|administra[cç][aã]o)\b/iu },
  { categoria: 'COMUNIDADE', icone: '👋', padrao: /\b(?:bem-vindo|bem vindo|boas-vindas|entrou no grupo|saiu do grupo|membro|participante|grupo)\b/iu },
  { categoria: 'RELACIONAMENTOS', icone: '💞', padrao: /\b(?:casal|namor|casamento|amizade|amigo|fam[ií]lia|filho|ado[cç][aã]o|parceiro)\b/iu },
  { categoria: 'INFORMAÇÕES', icone: '👤', padrao: /\b(?:perfil|ranking|estat[ií]stica|mensagens enviadas|experi[eê]ncia|n[ií]vel|xp|informa[cç][oõ]es pessoais)\b/iu },
  { categoria: 'JOGOS', icone: '🎮', padrao: /\b(?:jogo|quiz|desafio|pontua[cç][aã]o|aposta|roleta|forca|charada|sorteio|ganhou|perdeu|vit[oó]ria|derrota)\b/iu },
  { categoria: 'ECONOMIA', icone: '💰', padrao: /\b(?:pratas|moedas|carteira|transfer[eê]ncia|empr[eé]stimo|d[ií]vida|loja|compra|venda|item|banco)\b/iu },
  { categoria: 'MÍDIA', icone: '🎬', padrao: /\b(?:figurinha|sticker|imagem|foto|v[ií]deo|[aá]udio|m[uú]sica|download|arquivo|legenda)\b/iu },
  { categoria: 'UTILIDADES', icone: '⚙️', padrao: /\b(?:consulta|convers[aã]o|texto|calculadora|lembrete|comando|configura[cç][aã]o|configurado)\b/iu },
];

function normalizarTexto(texto) {
  return String(texto ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR');
}

function detectarCategoria(texto) {
  const entrada = String(texto ?? '');
  for (const item of CATEGORIAS) {
    if (item.padrao.test(entrada)) return item;
  }
  if (/^\s*(?:⚠️|❗|🚫)/u.test(entrada)) return { categoria: 'ATENÇÃO', icone: '⚠️' };
  if (/^\s*(?:❌|⛔)/u.test(entrada)) return { categoria: 'AVISOS', icone: '✕' };
  return { categoria: 'TICO', icone: '✦' };
}

function ehLinhaDeTitulo(linha) {
  const texto = String(linha ?? '').trim();
  if (!texto || texto.length > 86 || /https?:\/\/|@\d{5,}|\bR\$\s*\d|\bTK-[\w-]+/iu.test(texto)) return false;
  if (/^(?:[!./,#])\w+/u.test(texto)) return false;

  const negrito = texto.match(/^(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*)?\*([^*]{3,80})\*$/u);
  if (negrito) {
    const interno = negrito[1].trim();
    return !/^(?:R\$|TK-|\d+[.,]?\d*)/iu.test(interno);
  }

  const semEmoji = texto
    .replace(/^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*/u, '')
    .replace(/(?:\s*\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)+$/u, '')
    .trim();
  const letras = semEmoji.replace(/[^\p{L}\p{N}]/gu, '');
  return letras.length >= 4 &&
    letras === letras.toLocaleUpperCase('pt-BR') &&
    !/[.!?…]$/u.test(semEmoji);
}

function limparTitulo(linha) {
  return String(linha ?? '').trim()
    .replace(/^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*/u, emoji => emoji.trim() + ' ')
    .replace(/\*([^*]+)\*/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
}

const LARGURA_MAXIMA_LINHA_CORPO = 32;
const PREFIXO_CONTINUACAO_CORPO = '┋  ';

function dividirPalavraPorLargura(palavra, larguraMaxima) {
  if (stringWidth(palavra) <= larguraMaxima) return [palavra];
  if (/^(?:\*[^*]+\*|_[^_]+_|~[^~]+~)[.,!?;:…)]*$/u.test(palavra)) return [palavra];

  // Não quebrar links, endereços de e-mail ou identificadores copiáveis.
  if (/^(?:https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|[\da-f-]{24,})$/iu.test(palavra)) {
    return [palavra];
  }

  const grafemas = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter('pt-BR', { granularity: 'grapheme' }).segment(palavra), item => item.segment)
    : Array.from(palavra);
  const partes = [];
  let parte = '';

  for (const grafema of grafemas) {
    if (parte && stringWidth(parte + grafema) > larguraMaxima) {
      partes.push(parte);
      parte = grafema;
    } else {
      parte += grafema;
    }
  }

  if (parte) partes.push(parte);
  return partes;
}

function quebrarTextoComBarraLateral(texto, prefixoInicial) {
  const conteudo = String(texto ?? '').trim().replace(/\s+/gu, ' ');
  if (!conteudo) return [prefixoInicial.trimEnd()];

  const larguraPrefixo = Math.max(
    stringWidth(prefixoInicial),
    stringWidth(PREFIXO_CONTINUACAO_CORPO)
  );
  const larguraConteudo = Math.max(1, LARGURA_MAXIMA_LINHA_CORPO - larguraPrefixo);
  const palavras = conteudo.match(/(?:\*[^*]+\*|_[^_]+_|~[^~]+~)[^\s]*|\S+/gu) || [];
  const linhas = [];
  let prefixo = prefixoInicial;
  let atual = '';

  for (const palavra of palavras) {
    const partes = dividirPalavraPorLargura(palavra, larguraConteudo);

    for (let indice = 0; indice < partes.length; indice += 1) {
      const parte = partes[indice];
      const separador = atual && indice === 0 ? ' ' : '';
      const candidata = atual + separador + parte;

      if (stringWidth(prefixo + candidata) <= LARGURA_MAXIMA_LINHA_CORPO || !atual) {
        atual = candidata;
        continue;
      }

      linhas.push(prefixo + atual);
      prefixo = PREFIXO_CONTINUACAO_CORPO;
      atual = parte;
    }
  }

  if (atual) linhas.push(prefixo + atual);
  return linhas;
}

function formatarTextoComBarraLateral(texto, prefixoInicial = '┋• ') {
  return String(texto ?? '')
    .replace(/\r/g, '')
    .split('\n')
    .flatMap(linha => linha.trim()
      ? quebrarTextoComBarraLateral(linha.trim(), prefixoInicial)
      : ['┋']);
}

const MOLDURA_BASE_MENU = '╭────── ⋆｡°✧°｡⋆ ──────╮';
const ORNAMENTO_CABECALHO_MENU = '⋆｡°✧°｡⋆';
const LARGURA_MAXIMA_CABECALHO_MENU = stringWidth(MOLDURA_BASE_MENU);
const MARGEM_CABECALHO_MENU = 2;

// A moldura dos menus é fixa e compacta. Nenhum título pode alargá-la.
function criarMolduraMenu(_linhaTitulo, superior = true) {
  const cantoEsquerdo = superior ? '╭' : '╰';
  const cantoDireito = superior ? '╮' : '╯';
  return cantoEsquerdo + '────── ' + ORNAMENTO_CABECALHO_MENU + ' ──────' + cantoDireito;
}

function quebrarTituloCabecalhoMenu(titulo, prefixoInicial, sufixo, larguraMaxima) {
  const conteudo = String(titulo ?? '').trim().replace(/\s+/gu, ' ');
  if (!conteudo) return [prefixoInicial.trimEnd() + sufixo];

  const larguraPrefixo = Math.max(stringWidth(prefixoInicial), stringWidth(PREFIXO_CONTINUACAO_CORPO));
  const larguraConteudo = Math.max(
    1,
    larguraMaxima - larguraPrefixo - stringWidth(sufixo)
  );
  const palavras = conteudo.split(' ');
  const linhas = [];
  let prefixo = prefixoInicial;
  let atual = '';

  for (const palavra of palavras) {
    const partes = dividirPalavraPorLargura(palavra, larguraConteudo);
    for (let indice = 0; indice < partes.length; indice += 1) {
      const parte = partes[indice];
      const separador = atual && indice === 0 ? ' ' : '';
      const candidata = atual + separador + parte;
      if (stringWidth(prefixo + candidata + sufixo) <= larguraMaxima || !atual) {
        atual = candidata;
        continue;
      }
      linhas.push(prefixo + atual);
      prefixo = PREFIXO_CONTINUACAO_CORPO;
      atual = parte;
    }
  }

  if (atual) linhas.push(prefixo + atual + sufixo);
  return linhas;
}

/** Gera de forma centralizada o cabeçalho principal ou de secção de qualquer menu. */
function formatarCabecalhoMenu(titulo, { icone = '📋', tipo = 'principal' } = {}) {
  const tipoSecao = tipo === 'secao';
  const prefixo = tipoSecao ? `┋✦ ${icone} ` : `┋✦﹝${icone} `;
  const sufixo = tipoSecao ? ' ✦' : '﹞';
  // A moldura é fixa; só o título se adapta e quebra linhas quando necessário.
  const larguraTitulo = LARGURA_MAXIMA_CABECALHO_MENU - MARGEM_CABECALHO_MENU;
  const linhasTitulo = quebrarTituloCabecalhoMenu(titulo, prefixo, sufixo, larguraTitulo);

  return [
    criarMolduraMenu('', true),
    ...linhasTitulo,
    criarMolduraMenu('', false),
  ].join('\n');
}

function formatarLinhaCorpo(linha) {
  const texto = String(linha ?? '').trimEnd();
  if (!texto.trim()) return ['┋'];

  const aparado = texto.trim();
  if (/^(?:[!./,#])\w+/u.test(aparado)) {
    return quebrarTextoComBarraLateral(aparado, '┋⟡ ');
  }

  if (ehLinhaDeTitulo(aparado)) {
    return quebrarTextoComBarraLateral(limparTitulo(aparado) + ' ✧', '┋✧ ');
  }

  if (/^[┏┓┗┛┌┐└┘╔╗╚╝╭╮╰╯│┃┋║┠┨╠╣╦╩╬├┤┬┴┼─━═+|\s]+$/u.test(aparado)) {
    return [aparado];
  }

  const semMarcador = aparado.replace(/^(?:[•·▪▫▸►→➜✓✔✕✖-])\s*/u, '');
  return quebrarTextoComBarraLateral(semMarcador, '┋• ');
}

function criarMoldura(cantoEsquerdo, cantoDireito, largura) {
  const ornamento = MOLDURA_SUPERIOR.slice(1, -1);
  const larguraBase = stringWidth(cantoEsquerdo) + stringWidth(ornamento) + stringWidth(cantoDireito);
  const extensao = Math.max(0, Math.ceil(largura - larguraBase));
  const antes = Math.ceil(extensao / 2);
  const depois = extensao - antes;

  return cantoEsquerdo + '┉'.repeat(antes) + ornamento + '┉'.repeat(depois) + cantoDireito;
}

function criarSeparador(largura) {
  const extensao = Math.max(1, Math.ceil(largura - stringWidth('┋')));
  return `┋${'━'.repeat(extensao)}`;
}

function formatarCartaoTico(titulo, linhas = [], { icone = '✦', categoria = 'TICO', incluirCabecalhoCategoria = false, margemLargura = 2 } = {}) {
  const nome = String(titulo || '').trim();
  const linhaTitulo = `┋✦ ${nome} ✦`;
  const linhaCategoria = `┋✦﹝${icone} ${String(categoria).trim().toLocaleUpperCase('pt-BR')}﹞`;
  const largura = Math.max(
    stringWidth(MOLDURA_SUPERIOR),
    stringWidth(SEPARADOR),
    stringWidth(linhaTitulo) + Math.max(0, Number(margemLargura) || 0),
    incluirCabecalhoCategoria ? stringWidth(linhaCategoria) + Math.max(0, Number(margemLargura) || 0) : 0
  );
  const molduraSuperior = criarMoldura('┏', '┓', largura);
  const molduraInferior = criarMoldura('┗', '┛', largura);
  const separador = criarSeparador(largura);

  const corpo = (Array.isArray(linhas) ? linhas : [linhas])
    .flatMap(linha => String(linha ?? '').split(/\r?\n/u))
    .map(linha => linha.trimEnd());

  while (corpo[0] === '') corpo.shift();
  while (corpo[corpo.length - 1] === '') corpo.pop();

  const saida = incluirCabecalhoCategoria
    ? [
      molduraSuperior,
      linhaCategoria,
      molduraInferior,
      '',
      molduraSuperior,
      linhaTitulo,
      molduraInferior,
    ]
    : [
      molduraSuperior,
      linhaTitulo,
      molduraInferior,
    ];

  if (corpo.length) saida.push(...corpo.flatMap(formatarLinhaCorpo));
  saida.push(separador);
  return saida.join('\n');
}

function formatarCartaoTicoOrnamentado(titulo, linhas = [], opcoes = {}) {
  const saida = formatarCartaoTico(titulo, linhas, {
    ...opcoes,
    margemLargura: 0,
  }).split(/\r?\n/u);
  const ornamentoPersonalizado = typeof opcoes.ornamento === 'string' && opcoes.ornamento.trim();
  const ornamento = ornamentoPersonalizado
    ? opcoes.ornamento.trim()
    : '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  const linhaTitulo = `┋✦ ${String(titulo || '').trim()} ✦`;
  const molduraBase = `┏┉${ornamento}┉┓`;
  const extensao = ornamentoPersonalizado ? 0 : Math.ceil(Math.max(
    0,
    stringWidth(linhaTitulo) - stringWidth(molduraBase)
  ) / 2);
  const margem = ornamentoPersonalizado ? '┉' : '┉'.repeat(1 + extensao);
  const molduraSuperior = `┏${margem}${ornamento}${margem}┓`;
  const molduraInferior = `┗${margem}${ornamento}${margem}┛`;

  saida[0] = molduraSuperior;
  saida[2] = molduraInferior;
  saida[saida.length - 1] = `┋${'━'.repeat(Math.max(1, stringWidth(molduraSuperior) - 1))}`;

  return saida.join('\n');
}

function compactarCabecalhoCartaoTico(texto) {
  const valor = String(texto ?? '');
  const linhas = valor.split(/\r?\n/u);
  const titulo = linhas[1]?.match(/^┋✦\s(.+?)\s✦$/u)?.[1]?.trim();
  if (!titulo || linhas.length < 3) return valor;

  const cabecalhoCompacto = `┏━ ${titulo} ━┓`;
  linhas.splice(0, 3, cabecalhoCompacto);
  linhas[linhas.length - 1] = `┋${'━'.repeat(Math.max(1, stringWidth(cabecalhoCompacto) - 1))}`;
  return linhas.join('\n');
}

function compactarMolduraCabecalhoOrnamentadaCartaoTico(texto) {
  const valor = String(texto ?? '');
  const linhas = valor.split(/\r?\n/u);
  const titulo = linhas[1]?.match(/^┋✦\s.+?\s✦$/u);
  if (!titulo || linhas.length < 3) return valor;

  linhas[0] = '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┓';
  linhas[2] = '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┛';
  const ultimaLinha = linhas.length - 1;
  if (/^┋━+$/u.test((linhas[ultimaLinha] || '').trim())) {
    linhas[ultimaLinha] = `┋${'━'.repeat(Math.max(1, stringWidth(linhas[0]) - 1))}`;
  }
  return linhas.join('\n');
}

function formatarFeedbackTico(texto, tipo = 'info') {
  const simbolos = { sucesso: '✓', erro: '✕', aviso: '!', info: '✦' };
  const valor = String(texto ?? '').trim();
  if (!valor) return '';

  const linhas = valor.split(/\r?\n/u);
  const simbolo = simbolos[tipo] || simbolos.info;
  const primeira = linhas.shift().trim();
  const corpo = quebrarTextoComBarraLateral(primeira, '┋' + simbolo + ' ');
  for (const linha of linhas) {
    if (!linha.trim()) {
      corpo.push('┋');
      continue;
    }
    corpo.push(...quebrarTextoComBarraLateral(linha.trim(), '┋• '));
  }
  return corpo.join('\n');
}

function classificarFeedback(texto) {
  if (/^\s*(?:✅|✔️|✓|🎉|🟢)/u.test(texto) || /\b(?:salvo|salva|ativado|ativada|conclu[ií]do|confirmado|confirmada|realizada com sucesso)\b/iu.test(texto)) return 'sucesso';
  if (/^\s*(?:❌|⛔|✕|🚫)/u.test(texto) || /\b(?:erro|falha|n[aã]o foi poss[ií]vel|n[aã]o consegui|inv[aá]lido|insuficiente)\b/iu.test(texto)) return 'erro';
  if (/^\s*(?:⚠️|❗|🚨)/u.test(texto) || /\b(?:aten[cç][aã]o|cuidado|aviso|somente|apenas)\b/iu.test(texto)) return 'aviso';
  return 'info';
}

function jaEstaFormatada(texto) {
  const valor = String(texto ?? '').trim();
  const linhas = valor.split(/\r?\n/u);
  const primeiraLinha = linhas[0] || '';
  const possuiMoldura = primeiraLinha.startsWith('┏') && primeiraLinha.includes(MOLDURA_SUPERIOR.slice(2, -1));
  // Cartões compactos já têm cabeçalho e separador próprios. Reconhecê-los
  // evita que o decorador global os envolva novamente com outra moldura.
  const possuiMolduraOrnamentada =
    /^\u250F\u2509{3,}.*\u2513$/u.test(primeiraLinha.trim()) &&
    /^\u250B\s*\S.*$/u.test((linhas[1] || '').trim()) &&
    /^\u2517\u2509{3,}.*\u251B$/u.test((linhas[2] || '').trim());
  const possuiCabecalhoCompacto = /^┏━ .+ ━┓$/u.test(primeiraLinha.trim());
  const molduraSuperiorMenu = /^╭─{6,} ⋆｡°✧°｡⋆ ─{6,}╮$/u.test(primeiraLinha);
  const indiceMolduraInferiorMenu = molduraSuperiorMenu
    ? linhas.findIndex((linha, indice) => indice >= 2 && /^╰─{6,} ⋆｡°✧°｡⋆ ─{6,}╯$/u.test(linha.trim()))
    : -1;
  const linhasTituloMenu = indiceMolduraInferiorMenu >= 2 ? linhas.slice(1, indiceMolduraInferiorMenu) : [];
  const possuiCabecalhoDeMenu = molduraSuperiorMenu &&
    linhasTituloMenu.length > 0 &&
    /^┋✦﹝/u.test((linhasTituloMenu[0] || '').trim()) &&
    linhasTituloMenu.every((linha, indice) => indice === 0
      ? linha.trim().startsWith('┋✦﹝')
      : linha.startsWith(PREFIXO_CONTINUACAO_CORPO)) &&
    linhasTituloMenu.at(-1).trim().endsWith('﹞');
  return possuiMoldura ||
    possuiMolduraOrnamentada ||
    possuiCabecalhoCompacto ||
    possuiCabecalhoDeMenu ||
    /^┋(?:✓|✕|!|✦)\s/u.test(valor) ||
    /^┋✦﹝/u.test(valor);
}

function devePreservarConteudoOriginal(texto) {
  const valor = String(texto ?? '').trim();
  if (!valor) return true;
  if (/^\s*```/u.test(valor) || /^\s*(?:\{[\s\S]*\}|\[[\s\S]*\])\s*$/u.test(valor)) return true;
  if (/^(?:https?:\/\/\S+|www\.\S+)$/iu.test(valor)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(valor)) return true;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(valor)) return true;
  if (/^\+?\d[\d\s().-]{8,}\d$/u.test(valor)) return true;
  if (/^[A-Za-z0-9_-]{24,}$/u.test(valor)) return true;
  return false;
}

const MOLDURA_PREFIXO = '┉┉┉┉┉⋆｡𖦹°✦°𖦹｡⋆┉┉┉┉';

function formatarMensagemPrefixo(titulo, linhas = []) {
  const corpo = (Array.isArray(linhas) ? linhas : [linhas])
    .flatMap(linha => String(linha ?? '').split(/\r?\n/u))
    .map(linha => linha.trimEnd())
    .flatMap(linha => linha ? quebrarTextoComBarraLateral(linha, '┋ ') : ['┋']);

  return [
    `┏${MOLDURA_PREFIXO}┓`,
    `┋ ${String(titulo || '').trim()}`,
    `┗${MOLDURA_PREFIXO}┛`,
    ...corpo,
    '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join('\n');
}

function formatarMensagemGeral(texto, { incluirCabecalhoCategoria = false } = {}) {
  const original = String(texto ?? '').trim();
  if (!original || jaEstaFormatada(original) || devePreservarConteudoOriginal(original)) return original;

  const linhas = original.split(/\r?\n/u);
  const primeiras = linhas.filter(linha => linha.trim()).length;
  const tamanho = original.length;
  const tituloExiste = linhas.findIndex(linha => linha.trim() && ehLinhaDeTitulo(linha)) === 0;

  if (primeiras <= 2 && tamanho <= 210) {
    return formatarFeedbackTico(original, classificarFeedback(original));
  }

  const inicio = linhas.findIndex(linha => linha.trim());
  const categoria = detectarCategoria(original);
  const titulo = tituloExiste
    ? limparTitulo(linhas[inicio])
    : incluirCabecalhoCategoria && categoria.categoria !== 'TICO'
      ? categoria.categoria
      : 'RESPOSTA';
  const corpo = tituloExiste
    ? linhas.slice(inicio + 1)
    : linhas;
  return formatarCartaoTico(titulo, corpo, {
    ...categoria,
    incluirCabecalhoCategoria,
  });
}

module.exports = {
  MOLDURA_SUPERIOR,
  MOLDURA_INFERIOR,
  SEPARADOR,
  detectarCategoria,
  devePreservarConteudoOriginal,
  criarMolduraMenu,
  formatarCabecalhoMenu,
  formatarTextoComBarraLateral,
  formatarCartaoTico,
  formatarCartaoTicoOrnamentado,
  compactarCabecalhoCartaoTico,
  compactarMolduraCabecalhoOrnamentadaCartaoTico,
  formatarFeedbackTico,
  formatarMensagemGeral,
  formatarMensagemPrefixo,
  jaEstaFormatada,
};
