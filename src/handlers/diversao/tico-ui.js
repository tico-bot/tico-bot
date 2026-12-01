'use strict';

const CABECALHO_TICO = [
  '╔══════════════════════╗',
  '       🔥 Tico 🔥',
  '╚══════════════════════╝',
].join('\n');

const DIVISOR_TICO = '━━━━━━━━━━━━━━━━━━━━━━━━';
const RODAPE_TICO = '╰━━━━━━━━ ✦ 🔥 TICO BOT 🔥 ✦ ━━━━━━━━╯';

function limparTitulo(linha) {
  return String(linha ?? '')
    .replace(/\*/g, '')
    .replace(/[╔╭╚╰║│┃┏┓┗┛═━─]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 76);
}

function extrairTitulo(linha) {
  const texto = String(linha ?? '').trim();
  if (!texto) return null;
  const negrito = texto.match(/^(?:[\p{Extended_Pictographic}\uFE0F]+\s*)?\*([^*]{3,90})\*\s*$/u);
  if (negrito) return limparTitulo(negrito[1]);
  const letras = texto.replace(/[^\p{L}\p{N}]/gu, '');
  if (letras.length >= 5 && letras === letras.toLocaleUpperCase('pt-BR') && !/[.!?]/u.test(texto)) {
    return limparTitulo(texto);
  }
  return null;
}

function jaTemIdentidadeTico(texto) {
  return texto.startsWith(CABECALHO_TICO)
    || /^╭━━━〔\s*🔥\s*TICO BOT/iu.test(texto)
    || texto.startsWith('┏━━〔 👤 PERFIL DO USUÁRIO 〕');
}

/**
 * Monta cartões para respostas de comandos: mantém o conteúdo e a formatação
 * Markdown, acrescentando título, moldura lateral e divisões do Tico.
 */
function montarCartaoTico(conteudo) {
  const corpo = String(conteudo ?? '').trim();
  if (jaTemIdentidadeTico(corpo)) return corpo;

  const linhas = corpo ? corpo.split(/\r?\n/) : ['✨ Esta mensagem foi preparada pelo Tico.'];
  while (linhas.length && !linhas[0].trim()) linhas.shift();
  while (linhas.length && (!linhas[linhas.length - 1].trim() || linhas[linhas.length - 1].trim() === DIVISOR_TICO)) linhas.pop();

  const titulo = extrairTitulo(linhas[0]) || 'MENSAGEM DO TICO';
  if (extrairTitulo(linhas[0])) linhas.shift();

  const saida = [
    CABECALHO_TICO,
    '',
    '┏━━〔 ' + titulo + ' 〕━━┓',
  ];

  for (const linha of linhas) {
    const texto = String(linha ?? '').replace(/\s+$/u, '');
    if (!texto.trim()) {
      saida.push('┃');
      continue;
    }
    const subtitulo = extrairTitulo(texto);
    if (subtitulo) {
      saida.push('┠──〔 ' + subtitulo + ' 〕──┨');
      continue;
    }
    saida.push('┃ ' + texto);
  }

  saida.push('┗━━━━━━━━━━━━━━━━━━━━━━━━━━┛', '', RODAPE_TICO);
  return saida.join('\n');
}

/**
 * Envia uma mensagem no padrão Tico sem perder metadados do WhatsApp.
 * Também formata legendas de mídia, preservando imagem, vídeo e demais campos.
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
 * Envolve o socket durante o tratamento de um comando.
 * Só intercepta sendMessage; os restantes métodos continuam ligados ao socket original.
 */
function envolverSocketTico(sock) {
  if (!sock || typeof sock.sendMessage !== 'function') return sock;
  return new Proxy(sock, {
    get(target, propriedade) {
      if (propriedade === 'sendMessage') {
        return (jid, conteudo, opcoes) => enviarMensagemTico(target, jid, conteudo, opcoes);
      }
      const valor = Reflect.get(target, propriedade, target);
      return typeof valor === 'function' ? valor.bind(target) : valor;
    },
  });
}

module.exports = {
  CABECALHO_TICO,
  DIVISOR_TICO,
  RODAPE_TICO,
  montarCartaoTico,
  enviarMensagemTico,
  envolverSocketTico,
};