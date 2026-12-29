'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { downloadWhatsappMedia, withVideoConversion, MAX_MEDIA_BYTES, MediaInputError } = require('../../services/tico-media/whatsapp-media');
const { getGroupPrefix } = require('../../utils/config/prefixos');
const { VIDEO_INPUT_MAX_SECONDS } = require('../../services/tico-media/video-policy');
const { unwrapMessageContent } = require('../../utils/messaging/message-content');
const { isViewOnceMessage } = require('./figurinha');
const { formatarCartaoTico } = require('../../utils/mensagens');

const MAX_INPUT_BYTES = MAX_MEDIA_BYTES;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const MAX_DURATION_SECONDS = VIDEO_INPUT_MAX_SECONDS;
const DOWNLOAD_OPTIONS = {
  logger: { level: 'silent' },
};

function getFfmpegPath() {
  try {
    const bundled = require('ffmpeg-static');
    if (bundled && fs.existsSync(bundled)) return bundled;
  } catch { /* tenta o FFmpeg do sistema */ }

  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.join(directory, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch { /* tenta o próximo diretório */ }
  }

  throw new Error('FFmpeg não foi encontrado. Instale ffmpeg ou reinstale ffmpeg-static.');
}

function getFfprobePath() {
  try {
    const bundled = require('ffprobe-static');
    if (bundled?.path && fs.existsSync(bundled.path)) return bundled.path;
  } catch { /* reporta uma mensagem clara no momento da conversão */ }
  return null;
}

function getQuotedContextInfo(content) {
  const documentContent = content?.documentWithCaptionMessage?.message;
  const candidates = [
    content?.extendedTextMessage?.contextInfo,
    content?.imageMessage?.contextInfo,
    content?.videoMessage?.contextInfo,
    content?.documentMessage?.contextInfo,
    documentContent?.extendedTextMessage?.contextInfo,
    documentContent?.imageMessage?.contextInfo,
    documentContent?.videoMessage?.contextInfo,
    documentContent?.documentMessage?.contextInfo,
  ];
  return candidates.find(context => context?.quotedMessage) || null;
}

function getVideoFromMessage(message) {
  const unwrapped = unwrapMessageContent(message);
  const documentContent = unwrapped?.documentWithCaptionMessage?.message;
  const media = documentContent || unwrapped;
  const video = media?.videoMessage;
  if (video) return video;

  const document = media?.documentMessage;
  const mimetype = String(document?.mimetype || '').toLowerCase();
  if (document && (mimetype.startsWith('video/') || mimetype === 'image/gif')) return document;

  const image = media?.imageMessage;
  if (image && String(image.mimetype || '').toLowerCase().includes('gif')) return image;
  return null;
}

function getMediaSource(msg, content, jid) {
  const directVideo = getVideoFromMessage(content);
  if (directVideo) return { message: msg, media: directVideo, isQuoted: false };

  const contextInfo = getQuotedContextInfo(content);
  const quoted = contextInfo?.quotedMessage;
  if (!quoted) return null;
  const quotedVideo = getVideoFromMessage(quoted);
  if (!quotedVideo) return null;

  return {
    message: {
      key: {
        remoteJid: jid,
        id: contextInfo.stanzaId,
        fromMe: Boolean(contextInfo.fromMe),
        ...(contextInfo.participant ? { participant: contextInfo.participant } : {}),
      },
      message: quoted,
    },
    media: quotedVideo,
    isQuoted: true,
    quotedRaw: quoted,
  };
}

function detectExtension(buffer, mimetype = '') {
  const type = String(mimetype).toLowerCase();
  if (buffer.toString('ascii', 0, 6).startsWith('GIF8') || type === 'image/gif') return 'gif';
  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  if (buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'webm';
  if (type.includes('webm')) return 'webm';
  if (type.includes('quicktime')) return 'mov';
  if (type.includes('matroska')) return 'mkv';
  return 'mp4';
}

function runProcess(binary, args, timeoutMs = 120_000) {
  return new Promise((resolve, reject) => {
    execFile(binary, args, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) {
        error.stderr = String(stderr || '');
        reject(error);
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

async function readDuration(inputPath, durationHint = 0) {
  const ffprobe = getFfprobePath();
  if (ffprobe) {
    try {
      const result = await runProcess(ffprobe, [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        inputPath,
      ], 15_000);
      const duration = Number(result.stdout.trim());
      if (Number.isFinite(duration) && duration > 0) return duration;
    } catch { /* usa o valor informado pelo WhatsApp como fallback */ }
  }

  const hinted = Number(durationHint);
  if (Number.isFinite(hinted) && hinted > 0) return hinted;
  throw new MediaInputError('Não consegui identificar a duração do vídeo. Envie um vídeo MP4 ou WebM normal.');
}

function buildConversionArgs(inputPath, outputPath, { size, fps, quality }) {
  return [
    '-y',
    '-i', inputPath,
    '-map', '0:v:0',
    '-vf', 'fps=' + fps + ',scale=' + size + ':' + size + ':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1',
    '-an',
    '-sn',
    '-dn',
    '-c:v', 'libx264',
    '-profile:v', 'baseline',
    '-level', '3.1',
    '-preset', 'veryfast',
    '-crf', String(quality),
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-f', 'mp4',
    outputPath,
  ];
}

async function convertVideoToGifPlayback(buffer, extension, durationHint = 0) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 100) {
    throw new MediaInputError('O vídeo recebido está vazio ou inválido.');
  }
  if (buffer.length > MAX_INPUT_BYTES) {
    throw new MediaInputError('O vídeo ultrapassa o limite de 64 MB para conversão.');
  }

  const ffmpeg = getFfmpegPath();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-gif-'));
  const inputPath = path.join(directory, 'source.' + extension);
  const outputPath = path.join(directory, 'animated.mp4');

  try {
    fs.writeFileSync(inputPath, buffer);
    const duration = await readDuration(inputPath, durationHint);
    if (duration > MAX_DURATION_SECONDS + 0.25) {
      throw new MediaInputError('O vídeo tem ' + Math.ceil(duration) + ' segundos. O limite do /gif é ' + MAX_DURATION_SECONDS + ' segundos.');
    }

    const profiles = [
      { size: 480, fps: 12, quality: 29 },
      { size: 360, fps: 10, quality: 33 },
    ];

    for (const profile of profiles) {
      await runProcess(ffmpeg, buildConversionArgs(inputPath, outputPath, profile));
      if (!fs.existsSync(outputPath)) continue;
      const stats = fs.statSync(outputPath);
      if (stats.size > 1000 && stats.size <= MAX_OUTPUT_BYTES) {
        return {
          buffer: fs.readFileSync(outputPath),
          duration,
          sizeBytes: stats.size,
        };
      }
    }

    if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > MAX_OUTPUT_BYTES) {
      throw new MediaInputError('O GIF ficou acima de 16 MB mesmo após a compressão. Envie um vídeo mais curto ou com resolução menor.');
    }
    throw new Error('O FFmpeg não conseguiu gerar a animação. Tente outro vídeo.');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

async function handleGif(sock, msg, content, jid, dependencies = {}) {
  const source = getMediaSource(msg, content, jid);

  if (!source) {
    await sock.sendMessage(jid, {
      text: [
        '⚠️ *COMO USAR O /GIF*',
        '',
        'Envie um vídeo com *' + getGroupPrefix(jid) + 'gif* na legenda ou responda ao vídeo com o comando.',
        '',
        '*Limites:* até 35 segundos e 64 MB.',
        'O resultado é enviado em reprodução contínua, sem áudio.',
      ].join('\n'),
    }, { quoted: msg });
    return;
  }

  if (isViewOnceMessage(source.isQuoted ? source.quotedRaw : msg.message)) {
    await sock.sendMessage(jid, {
      text: '🔒 Não consigo converter uma mídia de visualização única. Peça que enviem o vídeo normalmente.',
    }, { quoted: msg });
    return;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });
  try {
    const inputBuffer = await downloadWhatsappMedia(source.message, {
      media: source.media,
      download: dependencies.downloadMediaMessage,
      context: { ...DOWNLOAD_OPTIONS, reuploadRequest: sock.updateMediaMessage },
    });

    const extension = detectExtension(inputBuffer, source.media.mimetype);
    const convert = dependencies.convertVideoToGifPlayback || convertVideoToGifPlayback;
    const result = await withVideoConversion(() => convert(inputBuffer, extension, source.media.seconds || 0));

    const caption = formatarCartaoTico('🎞️ GIF CONVERTIDO', [
      'O vídeo foi convertido para reprodução contínua.',
      'Duração: ' + result.duration.toFixed(1) + ' segundos',
      'Áudio removido para criar a animação.',
    ]);

    await sock.sendMessage(jid, {
      video: result.buffer,
      mimetype: 'video/mp4',
      gifPlayback: true,
      caption,
    }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
  } catch (error) {
    console.error('[gif] Falha ao converter vídeo:', error.message);
    await sock.sendMessage(jid, {
      text: '❌ *NÃO CONSEGUI CRIAR O GIF*\n' + (error instanceof MediaInputError ? error.message : 'Verifique o vídeo e tente novamente.'),
    }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
  }
}

module.exports = {
  handleGif,
  getVideoFromMessage,
  getMediaSource,
  detectExtension,
  buildConversionArgs,
  convertVideoToGifPlayback,
};
