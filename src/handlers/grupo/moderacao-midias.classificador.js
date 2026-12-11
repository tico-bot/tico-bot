'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const sharp = require('sharp');
const pino = require('pino');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const ffmpegPath = require('ffmpeg-static');
const ffprobePath = require('ffprobe-static')?.path;
const { unwrapMessageContent } = require('../../utils/message-content');

const executar = promisify(execFile);
const MODELO_MODERACAO = 'omni-moderation-latest';
const LIMITE_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const LIMITE_IMAGEM_BYTES = 20 * 1024 * 1024;
const LIMITE_DURACAO_VIDEO_SEGUNDOS = 180;
const TEMPO_LIMITE_API_MS = 18_000;
const CACHE_TTL_MS = 30 * 60_000;
const cacheAnalises = new Map();

function obterMidia(content) {
  const atual = unwrapMessageContent(content) || {};
  const tipos = [
    ['stickerMessage', 'figurinha'],
    ['imageMessage', 'imagem'],
    ['videoMessage', 'video'],
  ];
  for (const [campo, tipo] of tipos) {
    if (atual[campo]) return { tipo, campo, mensagem: atual[campo] };
  }
  return null;
}

function obterTamanhoDeclarado(mensagem) {
  const valor = mensagem?.fileLength;
  if (valor == null) return null;
  const tamanho = Number(typeof valor === 'object' && typeof valor.toNumber === 'function'
    ? valor.toNumber()
    : valor.toString?.() || valor);
  return Number.isSafeInteger(tamanho) && tamanho >= 0 ? tamanho : null;
}

function criarLoggerSilencioso() {
  return pino({ level: 'silent' });
}

async function descarregarMidia(sock, msg, downloader = downloadMediaMessage) {
  const buffer = await downloader(msg, 'buffer', {}, {
    logger: criarLoggerSilencioso(),
    reuploadRequest: sock?.updateMediaMessage,
  });
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw new Error('O WhatsApp não devolveu conteúdo de mídia válido.');
  }
  if (buffer.length > LIMITE_DOWNLOAD_BYTES) {
    throw new Error('A mídia excede o limite de análise.');
  }
  return buffer;
}

async function converterImagemParaJpeg(buffer) {
  const jpeg = await sharp(buffer, { animated: false, failOn: 'none' })
    .rotate()
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .resize({
      width: 1280,
      height: 1280,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 84, mozjpeg: true })
    .toBuffer();

  if (!jpeg.length || jpeg.length > LIMITE_IMAGEM_BYTES) {
    throw new Error('Não foi possível preparar uma imagem dentro do limite de análise.');
  }
  return jpeg;
}

async function extrairFramesVideo(buffer) {
  if (!ffmpegPath || !ffprobePath) {
    throw new Error('FFmpeg/FFprobe não estão disponíveis para analisar vídeos.');
  }

  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'tico-moderacao-'));
  const entrada = path.join(pasta, 'entrada.mp4');
  const frames = [];

  try {
    await fs.writeFile(entrada, buffer);
    const probe = await executar(
      ffprobePath,
      [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'json',
        entrada,
      ],
      { timeout: 10_000, windowsHide: true, maxBuffer: 256 * 1024 },
    );
    const metadata = JSON.parse(probe.stdout || '{}');
    const duracao = Number(metadata?.format?.duration);

    if (!Number.isFinite(duracao) || duracao <= 0 ||
        duracao > LIMITE_DURACAO_VIDEO_SEGUNDOS) {
      throw new Error('A duração do vídeo não permite uma análise segura.');
    }

    const instantes = [...new Set([
      Math.min(0.15, duracao / 4),
      duracao / 2,
      Math.max(0, duracao - Math.min(0.15, duracao / 4)),
    ].map(valor => Math.max(0, Number(valor.toFixed(2)))))];

    for (let indice = 0; indice < instantes.length; indice += 1) {
      const destino = path.join(pasta, 'frame-' + indice + '.jpg');
      await executar(
        ffmpegPath,
        [
          '-y',
          '-hide_banner',
          '-loglevel', 'error',
          '-ss', String(instantes[indice]),
          '-i', entrada,
          '-frames:v', '1',
          '-vf', 'scale=1280:1280:force_original_aspect_ratio=decrease',
          '-q:v', '5',
          '-threads', '1',
          destino,
        ],
        { timeout: 12_000, windowsHide: true, maxBuffer: 512 * 1024 },
      );
      const frame = await fs.readFile(destino);
      if (frame.length) frames.push(await converterImagemParaJpeg(frame));
    }

    if (!frames.length) throw new Error('Não foi possível extrair fotogramas do vídeo.');
    return frames;
  } finally {
    await fs.rm(pasta, { recursive: true, force: true }).catch(() => {});
  }
}

function lerPontuacao(resultados, categoria) {
  return Math.max(0, ...resultados.map(item => {
    const valor = Number(item?.category_scores?.[categoria]);
    return Number.isFinite(valor) ? Math.min(1, Math.max(0, valor)) : 0;
  }));
}

function categoriaSinalizada(resultados, categoria) {
  return resultados.some(item => item?.categories?.[categoria] === true);
}

function interpretarRespostaModeracao(data) {
  const resultados = Array.isArray(data?.results) ? data.results : [];
  if (!resultados.length) throw new Error('O serviço de moderação devolveu uma resposta vazia.');

  const sexual = {
    sinalizado: categoriaSinalizada(resultados, 'sexual'),
    pontuacao: lerPontuacao(resultados, 'sexual'),
  };
  const gore = {
    sinalizado: categoriaSinalizada(resultados, 'violence/graphic'),
    pontuacao: lerPontuacao(resultados, 'violence/graphic'),
  };

  return { sexual, gore, modelo: data.model || MODELO_MODERACAO };
}

async function consultarModeracao(imagens, apiKey, fetchImpl = global.fetch) {
  if (!apiKey || typeof apiKey !== 'string') {
    throw new Error('OPENAI_API_KEY não está configurada.');
  }
  if (typeof fetchImpl !== 'function') throw new Error('Fetch não está disponível neste ambiente.');

  const input = imagens.map(buffer => ({
    type: 'image_url',
    image_url: { url: 'data:image/jpeg;base64,' + buffer.toString('base64') },
  }));

  const resposta = await fetchImpl('https://api.openai.com/v1/moderations', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: MODELO_MODERACAO, input }),
    signal: AbortSignal.timeout(TEMPO_LIMITE_API_MS),
  });

  if (!resposta?.ok) {
    const status = Number(resposta?.status) || 0;
    throw new Error('O serviço de moderação respondeu com estado HTTP ' + status + '.');
  }
  return interpretarRespostaModeracao(await resposta.json());
}

function obterHashBuffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function limparCacheAnalises(agora = Date.now()) {
  for (const [hash, item] of cacheAnalises) {
    if (item.expiraEm <= agora) cacheAnalises.delete(hash);
  }
  while (cacheAnalises.size > 1000) {
    cacheAnalises.delete(cacheAnalises.keys().next().value);
  }
}

async function analisarBuffer({ buffer, tipo, apiKey = process.env.OPENAI_API_KEY, fetchImpl = global.fetch }) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new TypeError('Buffer de mídia inválido.');

  const hash = obterHashBuffer(buffer);
  limparCacheAnalises();
  const emCache = cacheAnalises.get(hash);
  if (emCache && emCache.expiraEm > Date.now()) return { ...emCache.resultado, hash, emCache: true };

  const imagens = tipo === 'video'
    ? await extrairFramesVideo(buffer)
    : [await converterImagemParaJpeg(buffer)];
  const resultado = await consultarModeracao(imagens, apiKey, fetchImpl);

  cacheAnalises.set(hash, {
    expiraEm: Date.now() + CACHE_TTL_MS,
    resultado,
  });
  limparCacheAnalises();
  return { ...resultado, hash, emCache: false, quadrosAnalisados: imagens.length };
}

function limparCacheAnalisesParaTestes() {
  cacheAnalises.clear();
}

module.exports = {
  MODELO_MODERACAO,
  LIMITE_DOWNLOAD_BYTES,
  LIMITE_IMAGEM_BYTES,
  obterMidia,
  obterTamanhoDeclarado,
  descarregarMidia,
  converterImagemParaJpeg,
  extrairFramesVideo,
  interpretarRespostaModeracao,
  consultarModeracao,
  analisarBuffer,
  obterHashBuffer,
  limparCacheAnalisesParaTestes,
};
