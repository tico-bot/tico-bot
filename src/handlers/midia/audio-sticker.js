'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const sharp = require('sharp');
const { downloadWhatsappMedia, MediaInputError, withVideoConversion, MAX_IMAGE_BYTES } = require('../../services/tico-media/whatsapp-media');

function downloadSoundMedia(sock, message, media, maxBytes) {
  return downloadWhatsappMedia(message, {
    media, maxBytes,
    context: { logger: { info() {} }, reuploadRequest: sock.updateMediaMessage },
  });
}

const { convertImageToSticker } = require('../../services/tico-media/stickers');
const {
  VIDEO_INPUT_MAX_SECONDS,
  VIDEO_STICKER_MAX_SECONDS,
  VIDEO_SOUND_15_MAX_SECONDS,
  VIDEO_SOUND_LONG_MAX_SECONDS,
  VIDEO_SOUND_EXPERIMENTAL_MAX_SECONDS,
  VIDEO_STICKER_MAX_BYTES,
  getVideoPlaybackSpeed,
} = require('../../services/tico-media/video-policy');
const { videoToStickerBuffer, isViewOnceMessage } = require('./figurinha');
const { unwrapMessageContent } = require('../../utils/messaging/message-content');
const { contarSticker: registrarSticker } = require('../../utils/persistence');
const { createTicoStickerMessage } = require('../../services/tico-media/sticker-metadata');
const { cacheSoundStickerMessage } = require('../../services/tico-media/sound-sticker-cache');
const downloadsHandler = require('../utilidade/downloads');
const { formatarCartaoTicoOrnamentado } = require('../../utils/mensagens');

const MAX_SOUND_SECONDS = 10;
const MAX_CUT_AUDIO_SECONDS = 10 * 60;
const MAX_CUT_SOURCE_SECONDS = 30 * 60;
const VIDEO_SOUND_SECONDS = VIDEO_STICKER_MAX_SECONDS;
const LEGACY_VIDEO_SOUND_SECONDS = 9;
const PENDING_TTL_MS = 2 * 60 * 1000;
const pendingSoundStickers = new Map();

function formatDurationLabel(durationSeconds) {
  const totalSeconds = Math.max(0, Math.round(Number(durationSeconds) || 0));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [];

  if (hours) parts.push(hours + (hours === 1 ? ' hora' : ' horas'));
  if (minutes) parts.push(minutes + (minutes === 1 ? ' minuto' : ' minutos'));
  if (seconds || !parts.length) parts.push(seconds + (seconds === 1 ? ' segundo' : ' segundos'));

  if (parts.length < 2) return parts[0];
  return parts.slice(0, -1).join(', ') + ' e ' + parts[parts.length - 1];
}

function getFfmpeg() {
  try {
    const bundled = require('ffmpeg-static');
    if (bundled && fs.existsSync(bundled)) return bundled;
  } catch { /* fall through to PATH */ }

  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch { /* try the next PATH entry */ }
  }
  throw new Error('FFmpeg não encontrado. Reinstale ffmpeg-static ou instale FFmpeg no sistema.');
}

function detectExt(buffer, mimetype = '') {
  if (mimetype.includes('gif') || (buffer.length >= 6 && /^GIF8[79]a$/.test(buffer.toString('ascii', 0, 6)))) return 'gif';
  if (mimetype.includes('webm') || (buffer[0] === 0x1A && buffer[1] === 0x45)) return 'webm';
  if (mimetype.includes('mpeg') || mimetype.includes('mp3')) return 'mp3';
  if (mimetype.includes('ogg')) return 'ogg';
  if (buffer.length > 12 && buffer.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  return 'ogg';
}

function buildQuotedMsg(jid, contextInfo, quoted) {
  return {
    key: {
      remoteJid: jid,
      id: contextInfo?.stanzaId,
      fromMe: Boolean(contextInfo?.fromMe),
      ...(contextInfo?.participant ? { participant: contextInfo.participant } : {}),
    },
    message: quoted,
  };
}

function getMediaContextInfo(content) {
  const documentContent = content?.documentWithCaptionMessage?.message;
  const candidates = [
    content?.extendedTextMessage?.contextInfo,
    content?.imageMessage?.contextInfo,
    content?.videoMessage?.contextInfo,
    content?.audioMessage?.contextInfo,
    content?.documentMessage?.contextInfo,
    documentContent?.extendedTextMessage?.contextInfo,
    documentContent?.imageMessage?.contextInfo,
    documentContent?.videoMessage?.contextInfo,
    documentContent?.audioMessage?.contextInfo,
    documentContent?.documentMessage?.contextInfo,
    content?.messageContextInfo,
  ];

  return candidates.find(context => context?.quotedMessage) ||
    candidates.find(Boolean) ||
    null;
}

/**
 * Abre os envelopes que o WhatsApp/Baileys pode colocar em volta da mídia.
 * O bloqueio de visualização única é feito antes desta função.
 */
function unwrapStickerMediaMessage(message) {
  let current = message;

  for (let depth = 0; depth < 10 && current && typeof current === 'object'; depth += 1) {
    const nested =
      current.documentWithCaptionMessage?.message ||
      current.deviceSentMessage?.message ||
      current.editedMessage?.message;

    if (nested) {
      current = nested;
      continue;
    }

    const unwrapped = unwrapMessageContent(current);
    if (unwrapped === current) break;
    current = unwrapped;
  }

  return current;
}

function getImageVideoFromMessage(message) {
  const media = unwrapStickerMediaMessage(message);
  let image = media?.imageMessage || null;
  let video = media?.videoMessage || null;
  const document = media?.documentMessage || null;
  const mimetype = String(document?.mimetype || '').toLowerCase();

  if (!image && !video && document) {
    if (mimetype.startsWith('video/') || mimetype === 'image/gif') video = document;
    else if (mimetype.startsWith('image/')) image = document;
  }

  // O WhatsApp pode representar GIFs como imageMessage ou documentMessage.
  // Trata GIF animado como vídeo para preservar todos os frames.
  if (image && String(image.mimetype || '').toLowerCase().includes('gif')) {
    video = image;
    image = null;
  }

  return { media, image, video };
}

function getAudioFromMessage(message) {
  const media = unwrapStickerMediaMessage(message);
  let audio = media?.audioMessage || null;
  const document = media?.documentMessage || null;
  const mimetype = String(document?.mimetype || '').toLowerCase();

  if (!audio && document && mimetype.startsWith('audio/')) audio = document;
  return { media, audio };
}

function runExec(file, args, timeout = 60_000, signal) {
  return withVideoConversion(() => new Promise((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024, ...(signal?{signal}:{}) }, (error, stdout, stderr) => {
      if (error) {
        error.stderr = String(stderr || '');
        reject(error);
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  }));
}

// Inspeção de uploads: valida duração e streams antes da conversão.
async function inspectUploadedMedia(buffer, ext, {signal} = {}) {
  const ffprobe = require('ffprobe-static').path;
  const file = path.join(os.tmpdir(), 'tico_studio_probe_' + crypto.randomUUID() + '.' + ext);
  try {
    fs.writeFileSync(file, buffer);
    const { stdout } = await runExec(ffprobe, ['-v','error',...require('../../services/tico-media/sticker-edit-policy').STRICT_UPLOAD_ARGS,
      '-show_entries','format=duration:stream=codec_type,width,height,duration', '-of','json', file], 15_000, signal);
    const info = JSON.parse(stdout);
    const streams = Array.isArray(info.streams) ? info.streams : [];
    const video = streams.find(s=>s.codec_type==='video');
    let duration = Number(info.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0) duration = Math.max(...streams.map(s=>Number(s.duration)||0),0);
    if ((!duration || duration<=0) && ext==='gif') duration = await getDuration(buffer, ext);
    if (!Number.isFinite(duration) || duration<=0 || streams.length>8 || (video &&
       (!video.width || !video.height || video.width>4096 || video.height>4096 || video.width*video.height>8_500_000)))
      throw new MediaInputError('Mídia inválida ou resolução acima do limite.');
    return {duration,hasVideo:Boolean(video),hasAudio:streams.some(s=>s.codec_type==='audio')};
  } catch(error) {
    if (error instanceof MediaInputError) throw error;
    throw new MediaInputError('Não consegui ler a mídia enviada. Utilize um arquivo compatível.');
  } finally { try {fs.unlinkSync(file);} catch {} }
}

async function getDuration(buffer, ext, hint = 0) {
  const known = Number(hint);
  let ffprobe = null;
  try { ffprobe = require('ffprobe-static').path; } catch { /* usa o valor do WhatsApp se disponível */ }
  const id = crypto.randomUUID();
  const inputPath = path.join(os.tmpdir(), 'tico_sound_probe_' + id + '.' + ext);

  try {
    fs.writeFileSync(inputPath, buffer);
    if (ffprobe) {
      try {
        const result = await runExec(ffprobe, [
          '-v', 'error',
          '-show_entries', 'format=duration',
          '-of', 'default=noprint_wrappers=1:nokey=1',
          inputPath,
        ], 15_000);
        const duration = Number(result.stdout.trim());
        if (Number.isFinite(duration) && duration > 0) return duration;
      } catch (error) {
        if (error instanceof MediaInputError) throw error;
        // Usa a duração do WhatsApp apenas como fallback.
      }
    }

    // GIFs frequentemente não publicam format.duration no ffprobe.
    // O Sharp informa o atraso de cada frame; a soma dá a duração real.
    if (ext === 'gif') {
      try {
        const metadata = await sharp(buffer, { animated: true }).metadata();
        const delays = Array.isArray(metadata.delay) ? metadata.delay : [];
        const totalMilliseconds = delays.reduce((sum, delay) => sum + Number(delay || 0), 0);
        if (totalMilliseconds > 0) return totalMilliseconds / 1000;
      } catch { /* tenta a duração indicada pela mensagem como fallback */ }
    }

    if (Number.isFinite(known) && known > 0) return known;
    throw new Error('Não consegui identificar a duração da mídia.');
  } finally {
    try { fs.unlinkSync(inputPath); } catch { /* ignore */ }
  }
}

function buildAtempoFilter(speed) {
  if (!Number.isFinite(speed) || speed <= 1.001) return null;
  const filters = [];
  let remaining = speed;
  while (remaining > 2.001) {
    filters.push('atempo=2');
    remaining /= 2;
  }
  if (remaining > 1.001) filters.push('atempo=' + remaining.toFixed(5));
  return filters.join(',');
}

function getVideoSoundAccelerationNotice(durationSeconds) {
  const duration = Number(durationSeconds);
  if (!Number.isFinite(duration) || duration <= VIDEO_SOUND_SECONDS) return null;

  const durationLabel = (Number.isInteger(duration) ? String(duration) : duration.toFixed(1)).replace('.', ',');
  const speed = getVideoPlaybackSpeed(duration, VIDEO_SOUND_SECONDS);
  const speedLabel = (Number.isInteger(speed) ? String(speed) : speed.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')).replace('.', ',');
  return '🎧 *FIGURINHA SONORA*\n\n' +
    'Opa! Esse vídeo tem *' + durationLabel + ' segundos*, mas a figurinha sonora comporta até *' +
    VIDEO_SOUND_SECONDS + ' segundos*.\n\n' +
    'Relaxa: não vou cortar nenhum pedaço! Vou acelerar o vídeo e o áudio juntos em *' +
    speedLabel + 'x* para caber tudo na figurinha.\n\n' +
    '💡 Prefere manter a velocidade original? Envie um vídeo de até *' +
    VIDEO_SOUND_SECONDS + ' segundos*.';
}

function formatarAvisoFigurinhaSonora(texto) {
  const linhas = String(texto || '').split(/\r?\n/u);
  const titulo = (linhas.shift() || '🎧 FIGURINHA SONORA').replace(/\*/gu, '').trim();
  return formatarCartaoTicoOrnamentado(titulo, linhas);
}

function getVideoOnlyAccelerationNotice(durationSeconds, targetSeconds = LEGACY_VIDEO_SOUND_SECONDS) {
  const duration = Number(durationSeconds);
  if (!Number.isFinite(duration) || duration <= targetSeconds) return null;

  const durationLabel = Number.isInteger(duration) ? String(duration) : duration.toFixed(1);
  const speed = getVideoPlaybackSpeed(duration, targetSeconds);
  const speedLabel = Number.isInteger(speed) ? String(speed) : speed.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return '🎬 O vídeo tem *' + durationLabel + ' segundos*. Vou acelerar apenas a animação ' +
    'em *' + speedLabel + 'x* para caber no limite de *' + targetSeconds + ' segundos*. O áudio original não será acelerado.';
}

async function toOpusAudio(buffer, ext, outputSeconds, speed = 1, options = {}) {
  const ffmpeg = getFfmpeg();
  const id = crypto.randomUUID();
  const inputPath = path.join(os.tmpdir(), 'tico_sound_in_' + id + '.' + ext);
  const outputPath = path.join(os.tmpdir(), 'tico_sound_out_' + id + '.ogg');

  try {
    fs.writeFileSync(inputPath, buffer);
    // O último pacote Opus pode ultrapassar ligeiramente o -t nominal.
    // Mantemos 250 ms de margem para o arquivo real nunca exceder o limite do WhatsApp.
    const requestedSeconds = Number(outputSeconds);
    const encoderMargin = requestedSeconds <= VIDEO_SOUND_EXPERIMENTAL_MAX_SECONDS ? 0.25 : 0;
    const safeOutputSeconds = Math.max(0.1, requestedSeconds - encoderMargin);
    const args = ['-y', ...(options.strictUpload ? require('../../services/tico-media/sticker-edit-policy').STRICT_UPLOAD_ARGS : []),
      ...(options.start > 0 ? ['-ss',String(options.start)] : []), '-i', inputPath, '-map', '0:a:0', '-vn'];
    const atempo = buildAtempoFilter(speed);
    if (atempo) args.push('-filter:a', atempo);
    args.push(
      '-t', String(safeOutputSeconds),
      '-ac', '1',
      '-ar', '48000',
      '-c:a', 'libopus',
      '-b:a', '64k',
      '-application', 'voip',
      '-avoid_negative_ts', 'make_zero',
      '-f', 'ogg',
      outputPath,
    );

    await runExec(ffmpeg, args, 90_000, options.signal);
    const audio = fs.readFileSync(outputPath);
    if (audio.length < 100) throw new Error('O áudio convertido ficou vazio.');
    let actualSeconds = outputSeconds;
    try {
      actualSeconds = await getDuration(audio, 'ogg');
    } catch { /* mantém a duração estimada se o ffprobe não conseguir ler o OGG */ }
    return {
      buffer: audio,
      seconds: Math.max(1, Math.ceil(Math.min(safeOutputSeconds, actualSeconds || safeOutputSeconds))),
      mimetype: 'audio/ogg; codecs=opus',
    };
  } finally {
    for (const file of [inputPath, outputPath]) {
      try { fs.unlinkSync(file); } catch { /* ignore */ }
    }
  }
}


// Para WebPs animados já existentes, preserva todos os frames e as durações;
// os vídeos originais já passam pelo codificador adaptativo com redução de FPS.
const SOUND_STICKER_COMPRESSION_PROFILES = [
  { size: 384, quality: 65 },
  { size: 320, quality: 55 },
  { size: 256, quality: 45 },
  { size: 192, quality: 35 },
  { size: 128, quality: 25 },
];

const STATIC_STICKER_COMPRESSION_PROFILES = [
  { size: 512, quality: 90 },
  { size: 448, quality: 82 },
  { size: 384, quality: 74 },
  { size: 320, quality: 64 },
  { size: 256, quality: 52 },
  { size: 192, quality: 38 },
  { size: 128, quality: 25 },
];

function isAnimatedWebpBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16 ||
      buffer.toString('ascii', 0, 4) !== 'RIFF' ||
      buffer.toString('ascii', 8, 12) !== 'WEBP') {
    return false;
  }
  const limit = Math.min(buffer.length - 4, 65536);
  for (let offset = 12; offset < limit; offset++) {
    if (buffer.toString('ascii', offset, offset + 4) === 'ANIM') return true;
  }
  return false;
}

async function compressAnimatedSoundSticker(buffer,maxBytes = VIDEO_STICKER_MAX_BYTES) {
  const metadata = await sharp(buffer, {
    animated: true,
    limitInputPixels: 80_000_000,
  }).metadata();
  if (!metadata.pages || metadata.pages < 2) {
    const error = new Error('A figurinha foi identificada como animada, mas não contém frames suficientes.');
    error.code = 'STICKER_COMPRESSION_FAILED';
    throw error;
  }

  let lastSize = buffer.length;
  for (const profile of SOUND_STICKER_COMPRESSION_PROFILES) {
    const candidate = await sharp(buffer, {
      animated: true,
      limitInputPixels: 80_000_000,
    })
      .resize(profile.size, profile.size, { fit: 'fill' })
      .webp({
        quality: profile.quality,
        effort: 6,
        smartSubsample: true,
        loop: metadata.loop ?? 0,
      })
      .toBuffer();

    lastSize = candidate.length;
    if (candidate.length <= maxBytes) {
      return candidate;
    }
  }

  const error = new Error('A figurinha animada permaneceu acima de 1 MB após todas as etapas de compressão (' +
    Math.ceil(lastSize / 1024) + ' KB).');
  error.code = 'STICKER_TOO_LARGE';
  throw error;
}

async function compressStaticSoundSticker(buffer,maxBytes = VIDEO_STICKER_MAX_BYTES) {
  let lastSize = buffer.length;
  for (const profile of STATIC_STICKER_COMPRESSION_PROFILES) {
    const candidate = await sharp(buffer, { limitInputPixels: 16_000_000 })
      .rotate()
      .resize(profile.size, profile.size, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: profile.quality, effort: 6, smartSubsample: true })
      .toBuffer();
    lastSize = candidate.length;
    if (candidate.length <= maxBytes) return candidate;
  }

  const error = new Error('A figurinha estática permaneceu acima de 1 MB após todas as etapas de compressão (' +
    Math.ceil(lastSize / 1024) + ' KB).');
  error.code = 'STICKER_TOO_LARGE';
  throw error;
}

async function ensureSoundStickerSize(sticker, maxBytes = VIDEO_STICKER_MAX_BYTES) {
  const buffer = Buffer.isBuffer(sticker) ? sticker : Buffer.from(sticker || []);
  if (buffer.length < 12) throw new Error('A figurinha sonora está vazia ou inválida.');
  if (buffer.length <= maxBytes) return buffer;

  const compressed = isAnimatedWebpBuffer(buffer)
    ? await compressAnimatedSoundSticker(buffer,maxBytes)
    : await compressStaticSoundSticker(buffer,maxBytes);

  if (compressed.length > maxBytes) {
    const error = new Error('A figurinha sonora ultrapassou 1 MB após a compressão.');
    error.code = 'STICKER_TOO_LARGE';
    throw error;
  }
  console.log('[sound-sticker] WebP comprimido de ' +
    Math.ceil(buffer.length / 1024) + ' KB para ' +
    Math.ceil(compressed.length / 1024) + ' KB.');
  return compressed;
}

function sendReaction(sock, msg, emoji) {
  return sock.sendMessage(msg.key.remoteJid, { react: { text: emoji, key: msg.key } }).catch(() => {});
}

function pendingKey(jid, senderJid) {
  return String(jid) + ':' + String(senderJid || jid);
}

function clearPending(key, expected) {
  const pending = pendingSoundStickers.get(key);
  if (!pending || (expected && pending !== expected)) return;
  clearTimeout(pending.timer);
  pendingSoundStickers.delete(key);
}

function storePending(sock, jid, key, pending, expiredText) {
  if (pendingSoundStickers.size >= 64) throw new MediaInputError('Há muitas figurinhas aguardando mídia. Tente novamente em instantes.');
  pending.timer = setTimeout(async () => {
    if (pendingSoundStickers.get(key) !== pending) return;
    pendingSoundStickers.delete(key);
    await sock.sendMessage(jid, { text: expiredText }).catch(() => {});
  }, PENDING_TTL_MS);
  pending.timer.unref?.();
  pendingSoundStickers.set(key, pending);
}

async function sendSoundSticker(sock, msg, jid, sticker, audio, senderJid, stickerCount, creatorName = msg?.pushName) {
  // Garante o limite no ponto de envio para proteger !sa, !splay e demais
  // fluxos que reutilizam este emissor, inclusive figurinhas já existentes.
  const safeSticker = await ensureSoundStickerSize(sticker);
  // Inclui o fluxo /saudio que pode finalizar noutra mensagem.
  const autoRename = await require('../../services/tico-media/auto-rename').getAutoRename(senderJid);

  // Baileys 7.2.2+ recebe o áudio pelo campo nativo `sound` e gera
  // audioStickerMessage com a estrutura de protocolo esperada pelo WhatsApp.
  const sentMessage = await sock.sendMessage(jid, createTicoStickerMessage({
    sticker: safeSticker,
    sound: audio.buffer,
    isAnimated: true,
    width: 512,
    height: 512,
  }, autoRename || { creatorName: creatorName || 'Usuário' }), msg?.key ? { quoted: msg } : undefined);
  if (sentMessage?.message) { try { cacheSoundStickerMessage(sentMessage); } catch(error) { console.warn('[sound-sticker] cache indisponível:',error.message); } }

  if (senderJid) registrarSticker(senderJid, jid, stickerCount);
  if (msg?.key) await sendReaction(sock, msg, '✅');
  return sentMessage;
}

async function handleVideoSoundSticker(sock, msg, content, jid, author, stickerCount, mode = 'standard') {
  const modeKey = ['long15', 'long', 'long25', 'hd'].includes(mode) ? mode : 'standard';
  const fixedDuration = { long15: VIDEO_SOUND_15_MAX_SECONDS, long: VIDEO_SOUND_LONG_MAX_SECONDS, long25: VIDEO_SOUND_EXPERIMENTAL_MAX_SECONDS }[modeKey];
  const targetSeconds = fixedDuration ?? VIDEO_SOUND_SECONDS;
  const maxInputSeconds = fixedDuration ?? VIDEO_INPUT_MAX_SECONDS;
  const command = fixedDuration ? 'sa' + fixedDuration : modeKey === 'hd' ? 'sahd' : 'sa';
  const preserveSpeed = modeKey !== 'standard';
  if (isViewOnceMessage(msg?.message) || isViewOnceMessage(content)) {
    await sock.sendMessage(jid, { text: 'Não consigo criar uma figurinha sonora a partir de mídia de visualização única.' }, { quoted: msg });
    return;
  }

  let video = content.videoMessage;
  let sourceMsg = msg;
  const contextInfo = content.extendedTextMessage?.contextInfo;
  const quotedRaw = contextInfo?.quotedMessage;

  if (!video && quotedRaw) {
    if (isViewOnceMessage(quotedRaw)) {
      await sock.sendMessage(jid, { text: 'O vídeo citado é de visualização única. Envie-o normalmente e tente novamente.' }, { quoted: msg });
      return;
    }
    const quoted = unwrapMessageContent(quotedRaw);
    video = quoted?.videoMessage;
    if (video) sourceMsg = buildQuotedMsg(jid, contextInfo, quoted);
  }

  if (!video) {
    const description = modeKey === 'long25'
      ? 'Modo experimental: mantém até 25 segundos sem acelerar nem cortar; pode exigir maior compressão para caber em 1 MB.'
      : fixedDuration
        ? 'A figurinha mantém até ' + fixedDuration + ' segundos sem acelerar; acima disso, envie um vídeo mais curto.'
        : modeKey === 'hd'
          ? 'A qualidade será priorizada dentro de 10 segundos. Vídeos maiores serão cortados automaticamente, sem acelerar.'
          : 'Vídeos maiores são acelerados junto com o áudio para preservar o conteúdo.';
    await sock.sendMessage(jid, {
      text: `Responda a um *vídeo com áudio* usando */${command}*.\n${description}`,
    }, { quoted: msg });
    return;
  }

  await sendReaction(sock, msg, '⏳');
  try {
    const buffer = await downloadSoundMedia(sock, sourceMsg, video);
    const commandText = content.conversation || content.extendedTextMessage?.text || content.videoMessage?.caption || '';
    const args = String(commandText).trim().replace(/^\S+\s*/, '');
    if (args && modeKey !== 'hd') {
      const { parseStickerInterval } = require('../../services/tico-media/sticker-edit-policy');
      const interval = parseStickerInterval(args);
      const clip = await require('../../services/tico-media/sticker-studio').renderStudio({
        visual:buffer,audio:null,mode:command,soundSource:'video',appearance:{fit:'contain'},interval,audioInterval:null,
      });
      await sendSoundSticker(sock,msg,jid,clip.sticker,clip.audio,msg.key.participant||msg.key.remoteJid,stickerCount,author);
      return;
    }
    const ext = detectExt(buffer, video.mimetype || '');
    const duration = await getDuration(buffer, ext, video.seconds);
    if (duration > maxInputSeconds + 0.25) {
      const detail = fixedDuration
        ? 'O modo */' + command + '* aceita vídeos de até *' + maxInputSeconds + ' segundos* e não corta nem acelera. Envie um vídeo menor.'
        : 'O vídeo tem *' + Math.ceil(duration) + 's*. O limite de entrada do */' + command + '* é *' + maxInputSeconds + ' segundos*.';
      await sock.sendMessage(jid, { text: detail }, { quoted: msg });
      await sendReaction(sock, msg, '❌');
      return;
    }

    if (modeKey === 'hd' && duration > targetSeconds + 0.05) {
      await sock.sendMessage(jid, {
        text: '✂️ *MODO HD — CORTE AUTOMÁTICO*\n\nO vídeo tem *' + Math.ceil(duration) + ' segundos*. Vou manter os primeiros *10 segundos* de imagem e áudio, sem acelerar a reprodução.',
      }, { quoted: msg });
    }

    const outputSeconds = Math.min(targetSeconds, duration);
    const speed = preserveSpeed ? 1 : getVideoPlaybackSpeed(duration, targetSeconds);
    const sticker = await videoToStickerBuffer(
      buffer,
      ext,
      duration,
      targetSeconds,
      async (actualDuration) => {
        if (modeKey !== 'standard') return;
        const notice = getVideoSoundAccelerationNotice(actualDuration);
        if (notice) {
          await sock.sendMessage(jid, {
            text: formatarAvisoFigurinhaSonora(notice),
          }, { quoted: msg });
        }
      },
      {
        preserveSpeed,
        compressionProfile: modeKey === 'long15' ? 'long' : modeKey,
      },
    );
    if (!sticker || sticker.length < 100) throw new Error('Não consegui converter o vídeo em WebP animado.');

    const audio = await toOpusAudio(buffer, ext, outputSeconds, speed);
    const senderJid = msg.key.participant || msg.key.remoteJid;
    await sendSoundSticker(sock, msg, jid, sticker, audio, senderJid, stickerCount, author);
  } catch (error) {
    console.error('[' + command + '] Falha ao criar figurinha sonora:', error.message);
    const detail = error instanceof MediaInputError ? error.message : /matches no streams|does not contain any stream|Stream map/i.test(error.stderr || error.message)
      ? 'O vídeo não contém uma faixa de áudio.'
      : error.code === 'VIDEO_TOO_LONG'
        ? `O vídeo excede o limite de entrada de ${maxInputSeconds} segundos.`
        : error.code === 'STICKER_TOO_LARGE'
          ? 'Mesmo após a compressão, a animação ultrapassou 1 MB. Envie um vídeo com menos movimento ou duração menor.'
          : 'Não consegui processar o vídeo. Confirme se ele tem áudio e tente outro arquivo.';
    await sock.sendMessage(jid, { text: '❌ ' + detail }, { quoted: msg }).catch(() => {});
    await sendReaction(sock, msg, '❌');
  }
}

async function handleAudioFirst(sock, msg, jid, sourceMsg, audioMessage, author) {
  await sendReaction(sock, msg, '⏳');

  try {
    const downloaded = await downloadSoundMedia(sock, sourceMsg, audioMessage);
    const buffer = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded || []);
    if (!buffer.length) throw new Error('O áudio citado está vazio ou indisponível.');

    const ext = detectExt(buffer, audioMessage.mimetype || '');
    const duration = await getDuration(buffer, ext, audioMessage.seconds);
    const audioWasTrimmed = duration > MAX_SOUND_SECONDS + 0.05;
    if (audioWasTrimmed) {
      await sock.sendMessage(jid, {
        text: '✂️ O áudio tem *' + Math.round(duration) + ' segundos*, mas a figurinha sonora suporta até *' +
          MAX_SOUND_SECONDS + ' segundos*. Vou cortar e manter os primeiros *' +
          MAX_SOUND_SECONDS + ' segundos*, sem acelerar o áudio.',
      }, { quoted: msg });
    }

    const audio = await toOpusAudio(buffer, ext, Math.min(MAX_SOUND_SECONDS, duration));
    const senderJid = msg.key.participant || msg.key.remoteJid;
    const key = pendingKey(jid, senderJid);
    clearPending(key);

    const pending = {
      audio,
      author,
      senderJid,
      mediaType: 'áudio',
      timer: null,
    };
    storePending(
      sock,
      jid,
      key,
      pending,
      `⌛ O áudio preparado expirou após *2 minutos*. Responda novamente ao áudio com */saudio* e depois envie uma imagem ou vídeo de até *${VIDEO_INPUT_MAX_SECONDS} segundos*.`
    );

    const preparedText = audioWasTrimmed
      ? `🔊 Áudio preparado! Guardei os primeiros *${MAX_SOUND_SECONDS} segundos* do original. Agora envie, nesta conversa, uma *imagem ou vídeo* (vídeo de até *${VIDEO_INPUT_MAX_SECONDS} segundos*; a animação final terá até *${LEGACY_VIDEO_SOUND_SECONDS} segundos*). O áudio não foi acelerado. Você tem *2 minutos* para enviar a segunda mídia.`
      : `🔊 Áudio preparado! Agora envie, nesta conversa, uma *imagem ou vídeo* (vídeo de até *${VIDEO_INPUT_MAX_SECONDS} segundos*; a animação final terá até *${LEGACY_VIDEO_SOUND_SECONDS} segundos*). Se o áudio passar de *${MAX_SOUND_SECONDS} segundos*, vou cortar e manter os primeiros ${MAX_SOUND_SECONDS}, sem acelerar. Você tem *2 minutos* para enviar a imagem ou o vídeo.`;
    await sock.sendMessage(jid, { text: preparedText }, { quoted: msg });
    await sendReaction(sock, msg, '✅');
  } catch (error) {
    console.error('[saudio] Falha ao preparar áudio citado:', error.message);
    const detail = error instanceof MediaInputError ? error.message : /matches no streams|does not contain any stream|Stream map/i.test(error.stderr || error.message)
      ? 'A mensagem citada não contém uma faixa de áudio válida.'
      : 'Não consegui preparar esse áudio. Confirme se ele está disponível e tente novamente.';
    await sock.sendMessage(jid, { text: '❌ ' + detail }, { quoted: msg }).catch(() => {});
    await sendReaction(sock, msg, '❌');
  }
}

async function handleSoundStickerImage(sock, msg, content, jid, author) {
  if (isViewOnceMessage(msg?.message) || isViewOnceMessage(content)) {
    await sock.sendMessage(jid, { text: 'Não consigo usar mídias de visualização única em figurinhas sonoras.' }, { quoted: msg });
    return;
  }

  const directMedia = getImageVideoFromMessage(content);
  let image = directMedia.image;
  let video = directMedia.video;
  let sourceMsg = msg;
  const contextInfo = getMediaContextInfo(content);
  const quotedRaw = contextInfo?.quotedMessage;

  if (!image && !video && quotedRaw) {
    if (isViewOnceMessage(quotedRaw)) {
      await sock.sendMessage(jid, { text: 'A mídia citada é de visualização única. Envie-a normalmente e tente novamente.' }, { quoted: msg });
      return;
    }

    const quotedMedia = getImageVideoFromMessage(quotedRaw);
    image = quotedMedia.image;
    video = quotedMedia.video;
    if (image || video) {
      sourceMsg = buildQuotedMsg(jid, contextInfo, quotedMedia.media);
    } else {
      const quotedAudio = getAudioFromMessage(quotedRaw);
      if (quotedAudio.audio) {
        const quotedSourceMsg = buildQuotedMsg(jid, contextInfo, quotedAudio.media);
        await handleAudioFirst(sock, msg, jid, quotedSourceMsg, quotedAudio.audio, author);
        return;
      }
    }
  }

  if (!image && !video) {
    const directAudio = getAudioFromMessage(content);
    if (directAudio.audio) {
      await handleAudioFirst(sock, msg, jid, msg, directAudio.audio, author);
      return;
    }
  }

  if (!image && !video) {
    await sock.sendMessage(jid, {
      text: '🎵 *Duas maneiras de criar uma figurinha sonora:*\n\n' +
        '1️⃣ Responda a uma *imagem ou vídeo* com */saudio* e depois envie um *áudio ou nota de voz*. Se passar de *' + MAX_SOUND_SECONDS + ' segundos*, vou cortar e manter os primeiros ' + MAX_SOUND_SECONDS + ' segundos, sem acelerar.\n\n' +
        '2️⃣ Responda a um *áudio ou nota de voz* com */saudio* e depois envie uma *imagem ou vídeo* (vídeo de até *' + VIDEO_INPUT_MAX_SECONDS + ' segundos*). Áudios longos também serão cortados para os primeiros ' + MAX_SOUND_SECONDS + ' segundos.\n\n' +
        'A animação final terá até *' + LEGACY_VIDEO_SOUND_SECONDS + ' segundos*; se o vídeo passar disso, somente a animação do vídeo será acelerada. O áudio nunca será acelerado por causa do limite. Você tem *2 minutos* para enviar a segunda mídia.',
    }, { quoted: msg });
    return;
  }

  await sendReaction(sock, msg, '⏳');
  try {
    const buffer = await downloadSoundMedia(sock, sourceMsg, image || video, image ? MAX_IMAGE_BYTES : undefined);

    let sticker;
    if (video) {
      const ext = detectExt(buffer, video.mimetype || '');
      const duration = await getDuration(buffer, ext, video.seconds);
      if (duration > VIDEO_INPUT_MAX_SECONDS + 0.25) {
        await sock.sendMessage(jid, {
          text: '❌ O vídeo tem *' + Math.ceil(duration) + ' segundos*. O limite de entrada do */saudio* é *' + VIDEO_INPUT_MAX_SECONDS + ' segundos*. Envie um vídeo mais curto.',
        }, { quoted: msg });
        await sendReaction(sock, msg, '❌');
        return;
      }

      sticker = await videoToStickerBuffer(
        buffer,
        ext,
        duration,
        LEGACY_VIDEO_SOUND_SECONDS,
        async (actualDuration) => {
          const notice = getVideoOnlyAccelerationNotice(actualDuration, LEGACY_VIDEO_SOUND_SECONDS);
          if (notice) await sock.sendMessage(jid, { text: notice }, { quoted: msg });
        },
      );
      if (!sticker || sticker.length < 100) throw new Error('Vídeo não pôde ser convertido para WebP animado.');
    } else {
      try {
        sticker = await convertImageToSticker(buffer);
      } catch (error) {
        sticker = await sharp(buffer, { limitInputPixels: 16_000_000 })
          .rotate()
          .flatten({ background: { r: 255, g: 255, b: 255 } })
          .resize(384, 384, { fit: 'fill' })
          .webp({ quality: 85 })
          .toBuffer();
      }
      if (!sticker || sticker.length < 100) throw new Error('Imagem não pôde ser convertida para WebP.');
    }

    const senderJid = msg.key.participant || msg.key.remoteJid;
    const key = pendingKey(jid, senderJid);
    clearPending(key);
    const pending = { sticker, author, senderJid, mediaType: video ? 'vídeo' : 'imagem', timer: null };
    storePending(
      sock,
      jid,
      key,
      pending,
      '⌛ O pedido de figurinha sonora expirou após *2 minutos*. Responda novamente à imagem ou vídeo com */saudio* e envie um áudio; se passar de *10 segundos*, vou manter apenas os primeiros *10 segundos*.'
    );

    const readyText = video
      ? '🎬 Vídeo preparado! Agora envie, nesta conversa, um áudio ou uma nota de voz. Se passar de *' + MAX_SOUND_SECONDS + ' segundos*, vou cortar e manter os primeiros ' + MAX_SOUND_SECONDS + ' segundos, sem acelerar. Vou juntar a animação e o áudio numa única figurinha sonora. Se o vídeo passar de *' + LEGACY_VIDEO_SOUND_SECONDS + ' segundos*, somente a animação será acelerada. Você tem *2 minutos* para enviar o áudio.'
      : '🖼️ Imagem preparada! Agora envie, nesta conversa, um áudio ou uma nota de voz. Se passar de *' + MAX_SOUND_SECONDS + ' segundos*, vou cortar e manter os primeiros ' + MAX_SOUND_SECONDS + ' segundos, sem acelerar. Você tem *2 minutos* para enviar o áudio.';
    await sock.sendMessage(jid, { text: readyText }, { quoted: msg });
    await sendReaction(sock, msg, '✅');
  } catch (error) {
    console.error('[saudio] Falha ao preparar imagem/vídeo:', error.message);
    await sock.sendMessage(jid, { text: error instanceof MediaInputError ? '❌ ' + error.message : `❌ Não consegui preparar essa imagem ou vídeo. Tente outra mídia de até ${VIDEO_INPUT_MAX_SECONDS} segundos.` }, { quoted: msg }).catch(() => {});
    await sendReaction(sock, msg, '❌');
  }
}

async function handlePendingAudio(sock, msg, content, jid, author, senderJid, stickerCount) {
  const key = pendingKey(jid, senderJid);
  const pending = pendingSoundStickers.get(key);
  if (pending?.processing || !pending?.sticker || !content.audioMessage) return false;

  if (isViewOnceMessage(msg?.message) || isViewOnceMessage(content)) {
    clearPending(key, pending);
    await sock.sendMessage(jid, { text: 'Não consigo anexar áudio de visualização única. Comece novamente com */saudio*.' }, { quoted: msg });
    return true;
  }

  pending.processing = true;
  await sendReaction(sock, msg, '⏳');
  try {
    const audioMessage = content.audioMessage;
    const buffer = await downloadSoundMedia(sock, msg, audioMessage);
    const ext = detectExt(buffer, audioMessage.mimetype || '');
    const duration = await getDuration(buffer, ext, audioMessage.seconds);
    const audioWasTrimmed = duration > MAX_SOUND_SECONDS + 0.05;
    if (audioWasTrimmed) {
      await sock.sendMessage(jid, {
        text: '✂️ O áudio tem *' + Math.round(duration) + ' segundos*, mas a figurinha sonora suporta até *' +
          MAX_SOUND_SECONDS + ' segundos*. Vou cortar e manter os primeiros *' +
          MAX_SOUND_SECONDS + ' segundos*, sem acelerar.',
      }, { quoted: msg });
    }

    const audio = await toOpusAudio(buffer, ext, Math.min(MAX_SOUND_SECONDS, duration));
    await sendSoundSticker(sock, msg, jid, pending.sticker, audio, senderJid, stickerCount, pending.author || author);
    clearPending(key, pending);
  } catch (error) {
    console.error('[saudio] Falha ao anexar áudio:', error.message);
    clearPending(key, pending);
    await sock.sendMessage(jid, {
      text: error instanceof MediaInputError ? '❌ ' + error.message : '❌ Não consegui processar esse áudio. Responda à imagem ou ao vídeo com */saudio* e envie outro arquivo de áudio válido.',
    }, { quoted: msg }).catch(() => {});
    await sendReaction(sock, msg, '❌');
  }

  return true;
}

async function handlePendingVisual(sock, msg, content, jid, author, senderJid, stickerCount) {
  const key = pendingKey(jid, senderJid);
  const pending = pendingSoundStickers.get(key);
  if (pending?.processing || !pending?.audio) return false;

  if (isViewOnceMessage(msg?.message) || isViewOnceMessage(content)) {
    clearPending(key, pending);
    await sock.sendMessage(jid, {
      text: 'Não consigo usar mídia de visualização única em figurinhas sonoras. Comece novamente respondendo ao áudio com */saudio*.',
    }, { quoted: msg });
    return true;
  }

  const media = getImageVideoFromMessage(content);
  if (!media.image && !media.video) return false;

  pending.processing = true;
  await sendReaction(sock, msg, '⏳');
  try {
    const downloaded = await downloadSoundMedia(sock, msg, media.image || media.video, media.image ? MAX_IMAGE_BYTES : undefined);
    const buffer = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded || []);
    if (!buffer.length) throw new Error('A imagem ou o vídeo enviado está vazio.');

    let sticker;
    if (media.video) {
      const ext = detectExt(buffer, media.video.mimetype || '');
      const duration = await getDuration(buffer, ext, media.video.seconds);
      if (duration > VIDEO_INPUT_MAX_SECONDS + 0.25) {
        clearPending(key, pending);
        await sock.sendMessage(jid, {
          text: '❌ O vídeo tem *' + Math.ceil(duration) + ' segundos*. O limite de entrada do */saudio* é *' + VIDEO_INPUT_MAX_SECONDS + ' segundos*. Envie uma imagem ou vídeo mais curto.',
        }, { quoted: msg });
        await sendReaction(sock, msg, '❌');
        return true;
      }

      sticker = await videoToStickerBuffer(
        buffer,
        ext,
        duration,
        9,
        async actualDuration => {
          const notice = getVideoOnlyAccelerationNotice(actualDuration);
          if (notice) await sock.sendMessage(jid, { text: notice }, { quoted: msg });
        },
      );
      if (!sticker || sticker.length < 100) {
        throw new Error('Vídeo não pôde ser convertido para WebP animado.');
      }
    } else {
      try {
        sticker = await convertImageToSticker(buffer);
      } catch {
        sticker = await sharp(buffer, { limitInputPixels: 16_000_000 })
          .rotate()
          .flatten({ background: { r: 255, g: 255, b: 255 } })
          .resize(384, 384, { fit: 'fill' })
          .webp({ quality: 85 })
          .toBuffer();
      }
      if (!sticker || sticker.length < 100) {
        throw new Error('Imagem não pôde ser convertida para WebP.');
      }
    }

    await sendSoundSticker(sock, msg, jid, sticker, pending.audio, senderJid, stickerCount, pending.author || author);
    clearPending(key, pending);
  } catch (error) {
    console.error('[saudio] Falha ao preparar mídia após selecionar áudio:', error.message);
    clearPending(key, pending);
    await sock.sendMessage(jid, {
      text: error instanceof MediaInputError ? '❌ ' + error.message : `❌ Não consegui processar essa imagem ou vídeo. Comece novamente respondendo ao áudio com */saudio* e depois envie outra mídia de até ${VIDEO_INPUT_MAX_SECONDS} segundos.`,
    }, { quoted: msg }).catch(() => {});
    await sendReaction(sock, msg, '❌');
  }

  return true;
}

function parseCutAudioSeconds(caption) {
  const parts = String(caption || '').trim().split(/\s+/);
  if (parts.length !== 2) return null;
  const match = parts[1].match(/^(\d{1,3})(?:s|seg|segundos)?$/i);
  if (!match) return null;
  const seconds = Number(match[1]);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_CUT_AUDIO_SECONDS) return null;
  return seconds;
}

async function handleSplayVideoLink(sock, msg, jid, author, stickerCount, link) {
  await sendReaction(sock, msg, '⏳');
  try {
    const result = await downloadsHandler.downloadVideoForSoundSticker(link, jid);
    if (result?.errorText) {
      await sock.sendMessage(jid, { text: result.errorText }, { quoted: msg });
      await sendReaction(sock, msg, '❌');
      return;
    }

    const videoBuffer = Buffer.isBuffer(result?.videoBuffer)
      ? result.videoBuffer
      : Buffer.from(result?.videoBuffer || []);
    if (videoBuffer.length < 1000) throw new Error('A plataforma não entregou um vídeo válido.');

    const ext = String(result?.ext || 'mp4').toLowerCase();
    const duration = await getDuration(videoBuffer, ext, result?.meta?.duration);
    if (duration > VIDEO_INPUT_MAX_SECONDS + 0.25) {
      await sock.sendMessage(jid, {
        text: '⏱️ O vídeo tem *' + formatDurationLabel(duration) + '*. O limite de entrada do */splay* é *' + VIDEO_INPUT_MAX_SECONDS + ' segundos*.',
      }, { quoted: msg });
      await sendReaction(sock, msg, '❌');
      return;
    }

    const audio = await toOpusAudio(videoBuffer, ext, Math.min(MAX_SOUND_SECONDS, duration));
    const sticker = await videoToStickerBuffer(
      videoBuffer,
      ext,
      duration,
      LEGACY_VIDEO_SOUND_SECONDS,
      async actualDuration => {
        const notice = getVideoOnlyAccelerationNotice(actualDuration, LEGACY_VIDEO_SOUND_SECONDS);
        if (notice) await sock.sendMessage(jid, { text: notice }, { quoted: msg });
      },
    );
    if (!sticker || sticker.length < 100) {
      throw new Error('O vídeo não pôde ser convertido em figurinha animada.');
    }

    if (duration > MAX_SOUND_SECONDS + 0.05) {
      const title = String(result?.meta?.title || 'Vídeo da rede social')
        .replace(/[\r\n*_~]/g, ' ')
        .slice(0, 100);
      await sock.sendMessage(jid, {
        text: '🎧 *ÁUDIO ENCONTRADO:* _' + title + '_\n\n✂️ O vídeo tem *' + formatDurationLabel(duration) +
          '* de áudio. A figurinha sonora permite até *' + MAX_SOUND_SECONDS +
          ' segundos*, então vou manter os primeiros *' + MAX_SOUND_SECONDS + ' segundos*.',
      }, { quoted: msg });
    }

    const senderJid = msg.key.participant || msg.key.remoteJid;
    await sendSoundSticker(sock, msg, jid, sticker, audio, senderJid, stickerCount, author);
  } catch (error) {
    console.error('[splay-link] Falha ao criar figurinha sonora pelo link:', error.message);
    const detail = error.code === 'STICKER_TOO_LARGE'
      ? 'A figurinha do vídeo permaneceu acima de 1 MB mesmo após a compressão. Tente um vídeo com menos movimento.'
      : error.code === 'STICKER_COMPRESSION_FAILED'
        ? 'Não consegui comprimir a figurinha do vídeo. Tente outra mídia.'
        : 'Não consegui criar a figurinha sonora desse link. Verifique se o vídeo é público, contém áudio e respeita o limite de duração.';
    await sock.sendMessage(jid, { text: '❌ ' + detail }, { quoted: msg }).catch(() => {});
    await sendReaction(sock, msg, '❌');
  }
}

async function handleYoutubeSoundSticker(sock, msg, content, jid, author, stickerCount, caption) {
  const query = String(caption || '').replace(/^[!.,\/]*splay\s*/i, '').trim();
  if (!query) {
    await sock.sendMessage(jid, {
      text: `🎵 *FIGURINHA SONORA*

Responda a uma *figurinha, imagem, vídeo ou GIF* com */splay <som>* para adicionar um áudio do YouTube.

Ou envie */splay <link>* com um vídeo do TikTok, Instagram, YouTube, Facebook ou X/Twitter.

O áudio é limitado aos primeiros *10 segundos*.`,
    }, { quoted: msg });
    return;
  }
  const isLinkInput = /^https?:\/\//i.test(query) || Boolean(downloadsHandler._getSplayPlatform?.(query));
  if (isLinkInput) {
    if (query.length > 2000) {
      await sock.sendMessage(jid, { text: 'O link enviado é demasiado longo. Envie o endereço direto da publicação.' }, { quoted: msg });
      return;
    }
    await handleSplayVideoLink(sock, msg, jid, author, stickerCount, query);
    return;
  }
  if (query.length > 180) {
    await sock.sendMessage(jid, { text: 'A pesquisa do */splay* deve ter até *180 caracteres*.' }, { quoted: msg });
    return;
  }

  const contextInfo = getMediaContextInfo(content);
  const quotedRaw = contextInfo?.quotedMessage;
  if (!quotedRaw) {
    await sock.sendMessage(jid, {
      text: `🖼️ Para usar o */splay*, responda à *figurinha, imagem, vídeo ou GIF* com */splay <som>*.

Ou envie */splay <link>* com um vídeo de uma das redes sociais suportadas.` ,
    }, { quoted: msg });
    return;
  }
  if (isViewOnceMessage(quotedRaw)) {
    await sock.sendMessage(jid, { text: 'Não consigo usar mídias de visualização única no */splay*.' }, { quoted: msg });
    return;
  }

  const quoted = unwrapStickerMediaMessage(quotedRaw);
  const quotedMedia = getImageVideoFromMessage(quoted);
  const isSticker = Boolean(quoted?.stickerMessage);
  const isImage = Boolean(quotedMedia.image);
  const isVideo = Boolean(quotedMedia.video);
  if (!isSticker && !isImage && !isVideo) {
    await sock.sendMessage(jid, {
      text: 'A mensagem respondida não contém uma *figurinha, imagem, vídeo ou GIF*. Responda directamente à mídia e tente novamente.',
    }, { quoted: msg });
    return;
  }

  await sendReaction(sock, msg, '⏳');
  try {
    const sourceMedia = isSticker ? quoted : quotedMedia.media;
    const sourceMsg = buildQuotedMsg(jid, contextInfo, sourceMedia);
    const downloaded = await downloadSoundMedia(sock, sourceMsg, isSticker ? quoted.stickerMessage : quotedMedia.image || quotedMedia.video);
    const mediaBuffer = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded || []);
    if (mediaBuffer.length < 12) throw new Error('A mídia respondida está vazia ou indisponível.');

    let sticker;
    if (isSticker) {
      if (
        mediaBuffer.toString('ascii', 0, 4) !== 'RIFF' ||
        mediaBuffer.toString('ascii', 8, 12) !== 'WEBP'
      ) {
        throw new Error('A figurinha respondida não contém um WebP válido.');
      }
      sticker = mediaBuffer;
    } else if (isVideo) {
      const ext = detectExt(mediaBuffer, quotedMedia.video.mimetype || '');
      const duration = await getDuration(mediaBuffer, ext, quotedMedia.video.seconds);
      if (duration > VIDEO_INPUT_MAX_SECONDS + 0.25) {
        await sock.sendMessage(jid, {
          text: 'O vídeo/GIF tem *' + Math.ceil(duration) + ' segundos*. O limite de entrada do */splay* é *' + VIDEO_INPUT_MAX_SECONDS + ' segundos*. Envie uma mídia mais curta.',
        }, { quoted: msg });
        await sendReaction(sock, msg, '❌');
        return;
      }
      sticker = await videoToStickerBuffer(
        mediaBuffer,
        ext,
        duration,
        LEGACY_VIDEO_SOUND_SECONDS,
        async actualDuration => {
          const notice = getVideoOnlyAccelerationNotice(actualDuration);
          if (notice) await sock.sendMessage(jid, { text: notice }, { quoted: msg });
        },
      );
      if (!sticker || sticker.length < 12) {
        throw new Error('O vídeo/GIF não pôde ser convertido em figurinha animada.');
      }
    } else {
      try {
        sticker = await convertImageToSticker(mediaBuffer);
      } catch {
        sticker = await sharp(mediaBuffer, { limitInputPixels: 16_000_000 })
          .rotate()
          .flatten({ background: { r: 255, g: 255, b: 255 } })
          .resize(384, 384, { fit: 'fill' })
          .webp({ quality: 85 })
          .toBuffer();
      }
      if (!sticker || sticker.length < 12) {
        throw new Error('A imagem não pôde ser convertida em figurinha.');
      }
    }

    const result = await downloadsHandler.getYoutubeAudioForSticker(query, jid);
    if (result?.errorText) {
      await sock.sendMessage(jid, { text: result.errorText }, { quoted: msg });
      await sendReaction(sock, msg, '❌');
      return;
    }
    const audioBuffer = Buffer.isBuffer(result?.audioBuffer)
      ? result.audioBuffer
      : Buffer.from(result?.audioBuffer || []);
    if (audioBuffer.length < 100) throw new Error('O YouTube não devolveu um áudio válido.');

    const extension = String(result?.meta?.ext || 'mp3').toLowerCase();
    const mimetype = extension === 'm4a' || extension === 'mp4'
      ? 'audio/mp4'
      : extension === 'ogg' || extension === 'opus'
        ? 'audio/ogg'
        : extension === 'webm'
          ? 'audio/webm'
          : 'audio/mpeg';
    const audioExt = detectExt(audioBuffer, mimetype);
    const duration = await getDuration(audioBuffer, audioExt, result?.meta?.duration);
    if (duration > MAX_CUT_SOURCE_SECONDS) {
      await sock.sendMessage(jid, {
        text: 'O áudio encontrado tem *' + Math.ceil(duration) + ' segundos*. Por segurança, o */splay* aceita fontes de até *' + MAX_CUT_SOURCE_SECONDS + ' segundos*.',
      }, { quoted: msg });
      await sendReaction(sock, msg, '❌');
      return;
    }

    const audioWasTrimmed = duration > MAX_SOUND_SECONDS + 0.05;
    if (audioWasTrimmed) {
      const title = String(result?.meta?.title || query).slice(0, 100);
      await sock.sendMessage(jid, {
        text: `🎧 *ÁUDIO ENCONTRADO:* _${title}_\n\n✂️ O áudio original tem *${formatDurationLabel(duration)}*. A figurinha sonora permite até *${MAX_SOUND_SECONDS} segundos*, então vou usar apenas os primeiros *${MAX_SOUND_SECONDS} segundos*.`,
      }, { quoted: msg });
    }

    const audio = await toOpusAudio(audioBuffer, audioExt, Math.min(MAX_SOUND_SECONDS, duration));
    const senderJid = msg.key.participant || msg.key.remoteJid;
    await sendSoundSticker(sock, msg, jid, sticker, audio, senderJid, stickerCount, author);
  } catch (error) {
    console.error('[splay] Falha ao criar figurinha sonora do YouTube:', error.message);
    const detail = error.code === 'STICKER_TOO_LARGE'
      ? 'A figurinha permaneceu acima de 1 MB mesmo após a compressão. Tente uma imagem ou figurinha com menos detalhes.'
      : error.code === 'STICKER_COMPRESSION_FAILED'
        ? 'Não consegui comprimir a figurinha. Tente outra mídia.'
        : 'Não consegui criar a figurinha sonora. Verifique se o áudio está disponível no YouTube e tente outra pesquisa.';
    await sock.sendMessage(jid, { text: '❌ ' + detail }, { quoted: msg }).catch(() => {});
    await sendReaction(sock, msg, '❌');
  }
}

async function handleCutAudio(sock, msg, content, jid, caption) {
  const targetSeconds = parseCutAudioSeconds(caption);
  if (!targetSeconds) {
    await sock.sendMessage(jid, {
      text: '✂️ *COMO CORTAR UM ÁUDIO*\n\nResponda a um áudio com */cortaraudio <segundos>*.\nExemplo: */cortaraudio 30* mantém os primeiros 30 segundos.\n\nEscolha um valor entre *1 e ' + MAX_CUT_AUDIO_SECONDS + ' segundos*.',
    }, { quoted: msg });
    return;
  }

  if (isViewOnceMessage(msg?.message) || isViewOnceMessage(content)) {
    await sock.sendMessage(jid, {
      text: 'Não consigo cortar áudios de visualização única. Envie o áudio normalmente e responda a ele com */cortaraudio ' + targetSeconds + '*.',
    }, { quoted: msg });
    return;
  }

  let sourceMsg = msg;
  let audioMessage = null;
  const contextInfo = getMediaContextInfo(content);
  const quotedRaw = contextInfo?.quotedMessage;

  if (quotedRaw) {
    if (isViewOnceMessage(quotedRaw)) {
      await sock.sendMessage(jid, {
        text: 'O áudio citado é de visualização única. Envie-o normalmente e tente novamente.',
      }, { quoted: msg });
      return;
    }
    const quotedAudio = getAudioFromMessage(quotedRaw);
    if (quotedAudio.audio) {
      audioMessage = quotedAudio.audio;
      sourceMsg = buildQuotedMsg(jid, contextInfo, quotedAudio.media);
    }
  }

  if (!audioMessage) {
    const directAudio = getAudioFromMessage(content);
    if (directAudio.audio) audioMessage = directAudio.audio;
  }

  if (!audioMessage) {
    await sock.sendMessage(jid, {
      text: 'Responda a um *áudio ou nota de voz* com */cortaraudio ' + targetSeconds + '*. Exemplo: */cortaraudio 30* para manter os primeiros 30 segundos.',
    }, { quoted: msg });
    return;
  }

  await sendReaction(sock, msg, '⏳');
  try {
    const downloaded = await downloadSoundMedia(sock, sourceMsg, audioMessage);
    const buffer = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded || []);
    if (!buffer.length) throw new Error('O áudio está vazio ou indisponível.');

    const ext = detectExt(buffer, audioMessage.mimetype || '');
    const duration = await getDuration(buffer, ext, audioMessage.seconds);
    if (duration > MAX_CUT_SOURCE_SECONDS) {
      await sock.sendMessage(jid, {
        text: 'O áudio tem *' + Math.round(duration) + ' segundos*. Por segurança, o */cortaraudio* aceita originais de até *' + MAX_CUT_SOURCE_SECONDS + ' segundos*.',
      }, { quoted: msg });
      await sendReaction(sock, msg, '❌');
      return;
    }
    if (duration <= targetSeconds + 0.05) {
      await sock.sendMessage(jid, {
        text: 'O áudio tem apenas *' + Math.round(duration) + ' segundos*, portanto já é menor ou igual ao corte solicitado de *' + targetSeconds + ' segundos*. Não há trecho para remover.',
      }, { quoted: msg });
      await sendReaction(sock, msg, '✅');
      return;
    }

    const audio = await toOpusAudio(buffer, ext, targetSeconds);
    const originalLabel = Math.round(duration);
    await sock.sendMessage(jid, {
      text: '✂️ *ÁUDIO CORTADO*\n\n⏱️ Duração original: *' + originalLabel + ' segundos*\n⏱️ Duração final: *' + targetSeconds + ' segundos*\n🎧 Mantive os primeiros *' + targetSeconds + ' segundos* do áudio.',
    }, { quoted: msg });
    await sock.sendMessage(jid, {
      audio: audio.buffer,
      mimetype: audio.mimetype,
      ptt: false,
    }, { quoted: msg });
    await sendReaction(sock, msg, '✅');
  } catch (error) {
    console.error('[cortaraudio] Falha ao cortar áudio:', error.message);
    await sock.sendMessage(jid, {
      text: error instanceof MediaInputError ? '❌ ' + error.message : '❌ Não consegui cortar esse áudio. Confirme se o arquivo está disponível e tente novamente.',
    }, { quoted: msg }).catch(() => {});
    await sendReaction(sock, msg, '❌');
  }
}

module.exports = {
  handleVideoSoundSticker,
  handleYoutubeSoundSticker,
  handleCutAudio,
  parseCutAudioSeconds,
  handleSoundStickerImage,
  handlePendingAudio,
  handlePendingVisual,
  getDuration,
  inspectUploadedMedia,
  toOpusAudio,
  formatDurationLabel,
  formatarAvisoFigurinhaSonora,
  getVideoSoundAccelerationNotice,
  getVideoOnlyAccelerationNotice,
  sendSoundSticker,
  ensureSoundStickerSize,
};
