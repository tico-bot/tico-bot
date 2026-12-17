'use strict';

const crypto = require('node:crypto');

const { TZ: TIME_ZONE, agoraLocal: obterPartesLocais, criarDataNoFuso } = require('../config/tempo');
const HORA_INICIO_SEMANA = 20;
const META_MENSAGENS_PADRAO = 100;

// Anti-Flood integrado à actividade: thresholds fixos, sem ajustes manuais.
const ANTI_FLOOD_JANELA_VOLUME_MS = 5_000;
const ANTI_FLOOD_LIMITE_VOLUME = 6;
const ANTI_FLOOD_JANELA_REPETICAO_MS = 30_000;
const ANTI_FLOOD_LIMITE_REPETICAO = 3;
const ANTI_FLOOD_JANELA_FIGURINHAS_MS = 10 * 60_000;
const ANTI_FLOOD_LIMITE_FIGURINHAS = 15;
const ANTI_FLOOD_RETENCAO_MS = 10 * 60_000;

const TIPOS_MIDIA_CONTABILIZAVEIS = new Set([
  'imageMessage',
  'videoMessage',
  'audioMessage',
  'documentMessage',
  'stickerMessage',
  'contactMessage',
  'locationMessage',
  'liveLocationMessage',
  'pollCreationMessage',
  'pollCreationMessageV2',
  'pollCreationMessageV3',
  'buttonsResponseMessage',
  'listResponseMessage',
  'templateButtonReplyMessage',
]);


function formatarDataLocal(ano, mes, dia) {
  return [ano, String(mes).padStart(2, '0'), String(dia).padStart(2, '0')].join('-');
}

/**
 * Semana do grupo: domingo às 20h até ao domingo seguinte às 20h,
 * sempre no fuso America/Sao_Paulo.
 */
function obterSemanaAtual(data = new Date()) {
  const partes = obterPartesLocais(data);
  const dataBase = new Date(Date.UTC(partes.ano, partes.mes - 1, partes.dia));
  let deslocamento = partes.diaSemana;

  if (partes.diaSemana === 0 && partes.hora < HORA_INICIO_SEMANA) {
    deslocamento += 7;
  }

  dataBase.setUTCDate(dataBase.getUTCDate() - deslocamento);
  const ano = dataBase.getUTCFullYear();
  const mes = dataBase.getUTCMonth() + 1;
  const dia = dataBase.getUTCDate();
  const fim = new Date(dataBase);
  fim.setUTCDate(fim.getUTCDate() + 7);

  const inicio = criarDataNoFuso(ano, mes, dia, HORA_INICIO_SEMANA);
  const fimSemana = criarDataNoFuso(
    fim.getUTCFullYear(), fim.getUTCMonth() + 1, fim.getUTCDate(), HORA_INICIO_SEMANA,
  );

  return {
    id: formatarDataLocal(ano, mes, dia),
    inicio,
    fim: fimSemana,
  };
}

function obterSemanaAnterior(data = new Date()) {
  const atual = obterSemanaAtual(data);
  return obterSemanaAtual(new Date(atual.inicio.getTime() - 1));
}

function normalizarTextoMensagem(texto) {
  return String(texto ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('pt-BR')
    .replace(/\s+/gu, ' ')
    .trim();
}

function extrairMensagemAtividade(content) {
  if (!content || typeof content !== 'object') {
    return { contabilizavel: false, texto: '', hash: null, figurinha: false };
  }

  const texto = String(
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    content.audioMessage?.caption ||
    content.documentMessage?.caption ||
    content.documentWithCaptionMessage?.message?.extendedTextMessage?.text ||
    '',
  ).trim();

  const tipos = Object.keys(content);
  const figurinha = Boolean(content.stickerMessage);
  const temTexto = texto.length > 0;
  const temMidia = tipos.some(tipo => TIPOS_MIDIA_CONTABILIZAVEIS.has(tipo));

  // Reações, votos e eventos de protocolo não representam mensagens de conversa.
  if (!temTexto && !temMidia) {
    return { contabilizavel: false, texto: '', hash: null, figurinha };
  }

  const textoNormalizado = normalizarTextoMensagem(texto);
  const media = tipos
    .filter(tipo => TIPOS_MIDIA_CONTABILIZAVEIS.has(tipo))
    .map(tipo => content[tipo]?.fileSha256)
    .find(valor => valor != null);
  const hashMidia = Buffer.isBuffer(media) || media instanceof Uint8Array
    ? Buffer.from(media).toString('base64')
    : (typeof media === 'string' ? media : '');
  const fingerprint = [textoNormalizado, hashMidia].filter(Boolean).join('|');
  const hash = fingerprint
    ? crypto.createHash('sha256').update(fingerprint).digest('hex')
    : null;

  return { contabilizavel: true, texto, hash, figurinha };
}

/**
 * Avaliação cirúrgica: bloqueia volume extremo, repetição exacta e enxurrada
 * de figurinhas. A violação acontece no próprio evento que cruza o limite.
 */
function avaliarAntiFloodAtividade(eventos = [], mensagem, agora = Date.now()) {
  const atual = Number.isFinite(Number(agora)) ? Number(agora) : Date.now();
  const anteriores = (Array.isArray(eventos) ? eventos : [])
    .map(evento => ({
      em: new Date(evento?.em).getTime(),
      hash: typeof evento?.hash === 'string' ? evento.hash : null,
      figurinha: evento?.figurinha === true,
    }))
    .filter(evento => Number.isFinite(evento.em) && evento.em <= atual &&
      atual - evento.em < ANTI_FLOOD_RETENCAO_MS);

  const eventoAtual = {
    em: atual,
    hash: typeof mensagem?.hash === 'string' ? mensagem.hash : null,
    figurinha: mensagem?.figurinha === true,
  };
  const recentes = [...anteriores, eventoAtual];
  const volume = recentes.filter(evento => atual - evento.em < ANTI_FLOOD_JANELA_VOLUME_MS);
  const repeticoes = eventoAtual.hash
    ? recentes.filter(evento => evento.hash === eventoAtual.hash &&
      atual - evento.em < ANTI_FLOOD_JANELA_REPETICAO_MS)
    : [];
  const figurinhas = recentes.filter(evento => evento.figurinha &&
    atual - evento.em < ANTI_FLOOD_JANELA_FIGURINHAS_MS);

  let motivo = null;
  if (volume.length >= ANTI_FLOOD_LIMITE_VOLUME) motivo = 'volume';
  else if (repeticoes.length >= ANTI_FLOOD_LIMITE_REPETICAO) motivo = 'repeticao';
  else if (figurinhas.length > ANTI_FLOOD_LIMITE_FIGURINHAS) motivo = 'figurinhas';

  return {
    violacao: Boolean(motivo),
    motivo,
    quantidade: motivo === 'volume' ? volume.length
      : motivo === 'repeticao' ? repeticoes.length
        : motivo === 'figurinhas' ? figurinhas.length : 0,
    eventos: recentes.slice(-30).map(evento => ({
      em: new Date(evento.em),
      hash: evento.hash,
      figurinha: evento.figurinha,
    })),
  };
}

module.exports = {
  TIME_ZONE,
  HORA_INICIO_SEMANA,
  META_MENSAGENS_PADRAO,
  ANTI_FLOOD_JANELA_VOLUME_MS,
  ANTI_FLOOD_LIMITE_VOLUME,
  ANTI_FLOOD_JANELA_REPETICAO_MS,
  ANTI_FLOOD_LIMITE_REPETICAO,
  ANTI_FLOOD_JANELA_FIGURINHAS_MS,
  ANTI_FLOOD_LIMITE_FIGURINHAS,
  ANTI_FLOOD_RETENCAO_MS,
  obterPartesLocais,
  obterSemanaAtual,
  obterSemanaAnterior,
  normalizarTextoMensagem,
  extrairMensagemAtividade,
  avaliarAntiFloodAtividade,
};
