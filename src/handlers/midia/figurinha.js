'use strict';

/**
 * Handler de Figurinhas — Tico Bot
 * Comandos: !s, !f, !desfig, !brat, !figtexto, !attp, !attp2, !attp3,
 *           !toimg, !togif,
 *           !figemoji, !figroblox, !figmeme,
 *           !figcoreana, !figraiva, !figengracada, !figdesenho,
 *           !fig, !pesquisafig, !qc, !qc2, !emojimix, !emoji, !menufig,
 *           !estourar
 */

const { downloadWhatsappMedia, MediaInputError, withVideoConversion, MAX_IMAGE_BYTES } = require('../../services/tico-media/whatsapp-media');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const sharp     = require('sharp');
const path      = require('path');
const fs        = require('fs');
const os        = require('os');
const crypto    = require('crypto');
const { execFile } = require('child_process');

const {
  convertImageToSticker,
  prepareStickerImage,
  convertVideoToSticker,
  convertBratSticker,
  convertTextoSticker,
  convertAttp3Sticker,
  isSupportedRasterImage,
} = require(path.join(__dirname, '..', '..', 'services', 'tico-media', 'stickers'));

const { fetchBuffer, fetchJson } = require(path.join(__dirname, '..', '..', 'fetchurl'));
const { contarSticker: registrarSticker } = require(path.join(__dirname, '..', '..', 'utils', 'persistence'));
const { logError } = require(path.join(__dirname, '..', '..', 'utils', 'logging'));
const { createTicoStickerMessage } = require(path.join(__dirname, '..', '..', 'services', 'tico-media', 'sticker-metadata'));
const { enviarMenuComandos } = require('../menus/helpers');
const {
  VIDEO_STICKER_MAX_SECONDS,
  VIDEO_SOUND_LONG_MAX_SECONDS,
  VIDEO_SOUND_EXPERIMENTAL_MAX_SECONDS,
  VIDEO_INPUT_MAX_SECONDS,
  VIDEO_STICKER_MAX_BYTES,
  getVideoPlaybackSpeed,
} = require(path.join(__dirname, '..', '..', 'services', 'tico-media', 'video-policy'));

// ═══════════════════════════════════════════════════════════════
// ─── CONSTANTS ────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

const VIDEO_FPS      = 12;
const VIDEO_SIZE     = 384;
const VIDEO_QUALITY  = 25;
const VIDEO_MAX_FRAMES = 300;
const VIDEO_COMPRESSION_PROFILES = {
  standard: [
    { fps: 12, size: 384, quality: 25 },
    { fps: 10, size: 360, quality: 22 },
    { fps: 8, size: 320, quality: 20 },
    { fps: 6, size: 288, quality: 17 },
    { fps: 5, size: 256, quality: 14 },
  ],
  long: [
    { fps: 10, size: 384, quality: 23 },
    { fps: 8, size: 360, quality: 21 },
    { fps: 6, size: 320, quality: 18 },
    { fps: 5, size: 288, quality: 15 },
    { fps: 4, size: 256, quality: 12 },
  ],
  hd: [
    { fps: 15, size: 512, quality: 85 },
    { fps: 12, size: 512, quality: 78 },
    { fps: 12, size: 448, quality: 70 },
    { fps: 10, size: 448, quality: 62 },
    { fps: 10, size: 384, quality: 55 },
    { fps: 8, size: 320, quality: 45 },
  ],
};
const ANIMATED_WEBP_MAX_FRAMES = 300;
const ANIMATED_WEBP_MAX_FRAME_PIXELS = 16_000_000;
const ANIMATED_WEBP_MAX_TOTAL_PIXELS = 80_000_000;
const ANIMATED_WEBP_MAX_DURATION_MS = 60_000;

const VIEW_ONCE_FIELDS = [
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
];

const VIEW_ONCE_STICKER_WARNINGS = [
  '🔒 *Essa mídia é de visualização única.* Não consigo transformá-la em figurinha. Peça para a pessoa enviá-la como imagem comum e tente novamente.',
  '⚠️ Não dá para criar figurinha a partir de uma imagem de visualização única. Reenvie a foto sem essa opção.',
  '👀 Essa imagem é de visualização única, por isso não consigo convertê-la em figurinha. Peça uma cópia enviada normalmente.',
  '🚫 Mídia temporária detectada! Para virar figurinha, ela precisa ser enviada sem o recurso de visualização única.',
  '📷 A visualização única impede esta conversão. Peça que enviem a imagem novamente como foto normal para eu criar a figurinha.',
];

// Usa o binário empacotado quando existe; em Linux, pode usar o ffmpeg do sistema.
function resolveFfmpegBin() {
  let bundled = null;
  try { bundled = require('ffmpeg-static'); } catch { /* pacote opcional/incompatível */ }
  if (bundled && fs.existsSync(bundled)) return bundled;
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    try { if (fs.statSync(candidate).isFile()) return candidate; } catch { /* tenta o próximo */ }
  }
  throw new Error('FFmpeg não encontrado. Instale ffmpeg no sistema ou reinstale ffmpeg-static para esta plataforma.');
}

// ─── Logger (substituível externamente) ──────────────────────
let logger = { level: 'silent' };
function setLogger(newLogger) { logger = newLogger; }

function createStickerMessage(sticker, msg, author) {
  return createTicoStickerMessage(sticker, {
    creatorName: author || msg?.pushName || 'Usuário',
  });
}

// ═══════════════════════════════════════════════════════════════
// ─── HELPER: detecta WebP animado pelo buffer ─────────────────
// ═══════════════════════════════════════════════════════════════

/**
 * Detecta se um buffer é um WebP animado verificando a presença do
 * chunk ANIM na estrutura binária — independente do metadata do WhatsApp.
 *
 * O campo `stickerMessage.isAnimated` do Baileys é NÃO confiável:
 * vários clientes WhatsApp não o preenchem corretamente.
 * Esta função é a fonte de verdade para distinguir sticker de vídeo
 * de sticker de imagem.
 *
 * @param {Buffer} buf
 * @returns {boolean}
 */
function isAnimatedWebp(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (buf.toString('ascii', 0, 4) !== 'RIFF') return false;
  if (buf.toString('ascii', 8, 12) !== 'WEBP') return false;
  // Chunk ANIM só existe em WebP animados — busca nos primeiros 64 KB
  const limit = Math.min(buf.length - 4, 65536);
  for (let i = 12; i < limit; i++) {
    if (buf.toString('ascii', i, i + 4) === 'ANIM') return true;
  }
  return false;
}

// ═══════════════════════════════════════════════════════════════
// ─── HELPER: detecta extensão real do buffer ──────────────────
// ═══════════════════════════════════════════════════════════════

/**
 * Detecta o formato de um buffer de vídeo/imagem pela sua assinatura binária.
 * @param {Buffer} buffer
 * @returns {'mp4'|'webm'|'gif'|'webp'|'mkv'}
 */
function detectExt(buffer) {
  if (!buffer || buffer.length < 12) return 'mp4';
  // MP4: ftyp box nos bytes 4–7
  if (buffer[4] === 0x66 && buffer[5] === 0x74 && buffer[6] === 0x79 && buffer[7] === 0x70) return 'mp4';
  // WebM / MKV: EBML header
  if (buffer[0] === 0x1A && buffer[1] === 0x45 && buffer[2] === 0xDF && buffer[3] === 0xA3) return 'webm';
  // GIF: "GIF"
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) return 'gif';
  // WebP: RIFF....WEBP
  if (buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50) return 'webp';
  return 'mp4';
}

// ═══════════════════════════════════════════════════════════════
// ─── HELPER: vídeo/GIF → WebP animado (sticker) ──────────────
// ═══════════════════════════════════════════════════════════════

/**
 * Converte um buffer de vídeo ou GIF em WebP animado via ffmpeg.
 * Usa perfis progressivos de FPS, resolução e qualidade para respeitar 1 MB.
 *
 * @param {Buffer} inputBuffer
 * @param {string} [inputExt='mp4']
 * @param {number} [durationHint=0]
 * @param {number} [maxStickerSeconds=VIDEO_STICKER_MAX_SECONDS]
 * @param {(duration:number)=>Promise<void>|void} [onDurationDetected]
 * @returns {Promise<Buffer|null>} WebP animado, ou null em caso de falha.
 */
function videoToStickerBuffer(...args) {
  return withVideoConversion(() => convertVideoFrames(...args));
}

async function convertVideoFrames(inputBuffer, inputExt = 'mp4', durationHint = 0, maxStickerSeconds = VIDEO_STICKER_MAX_SECONDS, onDurationDetected = null, options = {}) {
  const ffmpegBin = resolveFfmpegBin();
  const tmpId     = crypto.randomUUID();
  const tmpDir    = os.tmpdir();
  const inPath    = path.join(tmpDir, `${tmpId}_in.${inputExt}`);
  const framesDir = path.join(tmpDir, `${tmpId}_frames`);
  const outPath   = path.join(tmpDir, `${tmpId}_out.webp`);

  /**
   * Executa ffmpeg com timeout e retorna Promise<boolean>.
   * @param {string[]} args
   * @param {number} [timeoutMs=60000]
   * @returns {Promise<boolean>}
   */
  function runFfmpeg(args, timeoutMs = 60_000) {
    return new Promise((resolve) => {
      execFile(ffmpegBin, args, { timeout: timeoutMs, ...(options.signal?{signal:options.signal}:{}) }, (err, _stdout, stderr) => {
        if (err) console.log('ffmpeg err:', stderr?.slice(-300));
        resolve(!err);
      });
    });
  }

  fs.writeFileSync(inPath, inputBuffer);
  fs.mkdirSync(framesDir, { recursive: true });

  try {
    // Use a duração informada pelo WhatsApp; se faltar, consulte o arquivo via ffprobe.
    // Mede a duração real sempre que possível: video.seconds pode vir arredondado pelo WhatsApp.
    // Assim, vídeos dentro do limite não são acelerados por uma duração imprecisa.
    const hintedDuration = Number(durationHint);
    let probedDuration = 0;
    try {
      const ffprobeBin = require('ffprobe-static').path;
      probedDuration = await new Promise((resolve) => {
        execFile(ffprobeBin, ['-v', 'error', ...(options.strictUpload ? require('../../services/tico-media/sticker-edit-policy').STRICT_UPLOAD_ARGS : []), '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', inPath],
          { timeout: 10_000, ...(options.signal?{signal:options.signal}:{}) }, (err, stdout) => {
            const parsed = Number(String(stdout || '').trim());
            resolve(!err && Number.isFinite(parsed) && parsed > 0 ? parsed : 0);
          });
      });
    } catch { /* usa a duração informada pelo WhatsApp se ffprobe falhar */ }
    options.signal?.throwIfAborted();
    const sourceDuration = probedDuration > 0
      ? probedDuration
      : (Number.isFinite(hintedDuration) && hintedDuration > 0 ? hintedDuration : 0);
    if (sourceDuration > VIDEO_INPUT_MAX_SECONDS + 0.25) {
      const error = new Error('VIDEO_TOO_LONG:'+Math.ceil(sourceDuration));
      error.code = 'VIDEO_TOO_LONG';
      throw error;
    }
    const interval = options.interval ? require('../../services/tico-media/sticker-edit-policy').resolveStickerInterval(sourceDuration, Number(maxStickerSeconds), options.interval) : null;
    const duration = interval ? interval.duration : sourceDuration;
    if (typeof onDurationDetected === 'function') {
      try {
        await onDurationDetected(duration);
      } catch (notifyError) {
        console.warn('⚠️ Não consegui enviar o aviso de duração do vídeo:', notifyError.message);
      }
    }
    // Os modos long e HD preservam a velocidade original. No HD, a quantidade
    // de frames limita a animação aos primeiros 10 segundos (corte automático).
    const allowsExperimental25 = options.compressionProfile === 'long25';
    const maximumStickerSeconds = allowsExperimental25 ? VIDEO_SOUND_EXPERIMENTAL_MAX_SECONDS : VIDEO_SOUND_LONG_MAX_SECONDS;
    const targetDuration = Math.max(1, Math.min(maximumStickerSeconds, Number(maxStickerSeconds) || VIDEO_STICKER_MAX_SECONDS));
    const preserveSpeed = options.preserveSpeed === true || Boolean(interval);
    const playbackSpeed = preserveSpeed ? 1 : getVideoPlaybackSpeed(duration, targetDuration);
    const playbackFactor = 1 / playbackSpeed;
    const profileName = ['long', 'long25', 'hd'].includes(options.compressionProfile)
      ? (options.compressionProfile === 'long25' ? 'long' : options.compressionProfile)
      : 'standard';
    const profiles = VIDEO_COMPRESSION_PROFILES[profileName];
    const baseProfile = profiles[0];
    const outputDuration = Math.min(targetDuration, duration > 0 ? duration / playbackSpeed : targetDuration);
    const maxFrames = Math.max(1, Math.min(VIDEO_MAX_FRAMES, Math.ceil(outputDuration * baseProfile.fps)));
    const videoFilter = [
      ...(interval ? ['trim=start='+interval.start+':end='+interval.end, 'setpts=PTS-STARTPTS'] : []),
      ...(playbackFactor < 1 ? ['setpts='+playbackFactor.toFixed(8)+'*PTS'] : []),
      'fps='+baseProfile.fps,
      'scale='+baseProfile.size+':'+baseProfile.size+(options.appearance ? ':force_original_aspect_ratio=decrease' : ''),
    ].join(',');

    // ─── Extração de frames ──────────────────────────────────
    const extractOk = await runFfmpeg([
      '-y', ...(options.strictUpload ? require('../../services/tico-media/sticker-edit-policy').STRICT_UPLOAD_ARGS : []), '-i', inPath,
      '-vf', videoFilter,
      '-frames:v', String(maxFrames),
      '-f', 'image2',
      path.join(framesDir, 'f_%04d.png'),
    ]);

    console.log(`🎬 FFmpeg extração: ${extractOk ? 'OK' : 'FALHA'}`);
    options.signal?.throwIfAborted();
    if (!extractOk) return null;

    const frameFiles = fs
      .readdirSync(framesDir)
      .filter(f => f.endsWith('.png'))
      .sort()
      .slice(0, maxFrames);

    console.log(`📹 Frames extraídos: ${frameFiles.length} (duração original:${duration ? duration.toFixed(2) + 's' : 'desconhecida'}, aceleração:${playbackFactor < 1 ? (1 / playbackFactor).toFixed(2) + 'x' : 'normal'}, fps:${baseProfile.fps}, size:${baseProfile.size}x${baseProfile.size})`);
    if (frameFiles.length === 0) return null;
    if (options.appearance) {
      for (const frame of frameFiles) {
        options.signal?.throwIfAborted();
        const file = path.join(framesDir,frame);
        const prepared = await prepareStickerImage(fs.readFileSync(file), options.appearance, baseProfile.size);
        fs.writeFileSync(file, prepared);
      }
    }

    // Reencoda progressivamente até o WebP ficar dentro de 1 MB.
    // A duração e a ordem dos frames não mudam entre as tentativas.
    let lastSize = 0;
    for (const profile of profiles) {
      options.signal?.throwIfAborted();
      const profileFrames = Math.max(1, Math.min(frameFiles.length, Math.ceil(outputDuration * profile.fps)));
      const webpOk = await runFfmpeg([
        '-y',
        '-framerate', String(baseProfile.fps),
        '-i', path.join(framesDir, 'f_%04d.png'),
        '-vf', `fps=${profile.fps},scale=${profile.size}:${profile.size}`,
        '-frames:v', String(profileFrames),
        '-vcodec', 'libwebp',
        '-lossless', '0',
        '-q:v', String(profile.quality),
        '-method', '6',
        '-loop', '0',
        '-preset', 'default',
        '-an', '-fps_mode', 'passthrough',
        '-f', 'webp',
        outPath,
      ]);
      options.signal?.throwIfAborted();
      if (!webpOk || !fs.existsSync(outPath)) continue;

      const result = fs.readFileSync(outPath);
      lastSize = result.length;
      if (result.length <= VIDEO_STICKER_MAX_BYTES) {
        console.log(`✅ Sticker gerado: ${(result.length / 1024).toFixed(0)}KB (fps:${profile.fps} q:${profile.quality} frames:${profileFrames} size:${profile.size}px perfil:${profileName})`);
        return result;
      }
      console.warn(`⚠️ WebP acima de 1 MB (${(result.length / 1024).toFixed(0)}KB); reduzindo perfil de compressão.`);
    }

    const sizeError = new Error(`STICKER_TOO_LARGE:${lastSize}`);
    sizeError.code = 'STICKER_TOO_LARGE';
    throw sizeError;

  } finally {
    for (const p of [inPath, outPath]) {
      try { fs.unlinkSync(p); } catch { /* ignora */ }
    }
    try { fs.rmSync(framesDir, { recursive: true, force: true }); } catch { /* ignora */ }
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── HELPER: monta objeto quotedMsg para downloadMediaMessage ─
// ═══════════════════════════════════════════════════════════════

/**
 * Constrói o objeto de mensagem citada no formato esperado pelo Baileys.
 * @param {string} jid
 * @param {object} contextInfo
 * @param {object} quoted
 * @returns {object}
 */
function buildQuotedMsg(jid, contextInfo, quoted) {
  return {
    key: {
      remoteJid:   jid,
      id:          contextInfo.stanzaId,
      fromMe:      false,
      participant: contextInfo.participant,
    },
    message: quoted,
  };
}

// ═══════════════════════════════════════════════════════════════
// ─── !s / !f ──────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

/** Detecta envelopes de visualização única, inclusive aninhados em mensagens temporárias. */
function isViewOnceMessage(message) {
  let current = message;
  for (let depth = 0; depth < 10 && current && typeof current === 'object'; depth += 1) {
    if (VIEW_ONCE_FIELDS.some(field => current[field] != null)) return true;
    if (current.imageMessage?.viewOnce === true || current.videoMessage?.viewOnce === true) return true;

    current =
      current.ephemeralMessage?.message ||
      current.documentWithCaptionMessage?.message ||
      current.deviceSentMessage?.message ||
      null;
  }
  return false;
}

function getViewOnceStickerWarning() {
  const index = Math.min(
    VIEW_ONCE_STICKER_WARNINGS.length - 1,
    Math.floor(Math.random() * VIEW_ONCE_STICKER_WARNINGS.length),
  );
  return VIEW_ONCE_STICKER_WARNINGS[index];
}

async function avisarVisualizacaoUnica(sock, msg, jid) {
  await sock.sendMessage(jid, { text: getViewOnceStickerWarning() }, { quoted: msg });
}

async function handleSticker(sock, msg, content, jid, author, stickerCount) {
  const args=String(content.conversation||content.extendedTextMessage?.text||content.videoMessage?.caption||content.imageMessage?.caption||'').trim().replace(/^\S+\s*/, '');
  let interval=null;
  if (/^\d/u.test(args)) {
    try { interval=require('../../services/tico-media/sticker-edit-policy').parseStickerInterval(args); }
    catch(error){await sock.sendMessage(jid,{text:'❌ '+error.message},{quoted:msg});return true;}
  }
  if (isViewOnceMessage(msg?.message) || isViewOnceMessage(content)) {
    await avisarVisualizacaoUnica(sock, msg, jid);
    return true;
  }

  const imageMsg = content.imageMessage;
  const videoMsg = content.videoMessage;

  if (imageMsg || videoMsg) {
    await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });
    await processMedia(sock, msg, content, jid, author, stickerCount, interval);
    return true;
  }

  const contextInfo = content.extendedTextMessage?.contextInfo;
  const quoted      = contextInfo?.quotedMessage;

  if (quoted && isViewOnceMessage(quoted)) {
    await avisarVisualizacaoUnica(sock, msg, jid);
    return true;
  }

  if (quoted) {
    const qImage = quoted.imageMessage;
    const qVideo = quoted.videoMessage;
    if (!qImage && !qVideo) {
      await sock.sendMessage(jid, { text: '⚠️ Responda a uma *imagem* ou *vídeo* com !s.' }, { quoted: msg });
      return false;
    }
    await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });
    await processMedia(sock, buildQuotedMsg(jid, contextInfo, quoted), quoted, jid, author, stickerCount, interval);
    return true;
  }

  return false;
}

// ═══════════════════════════════════════════════════════════════
// ─── processMedia ─────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

function getVideoAccelerationNotice(durationSeconds) {
  const duration = Number(durationSeconds);
  if (!Number.isFinite(duration) || duration <= VIDEO_STICKER_MAX_SECONDS) return null;
  const durationLabel = Number.isInteger(duration) ? String(duration) : duration.toFixed(1);
  const speed = getVideoPlaybackSpeed(duration, VIDEO_STICKER_MAX_SECONDS);
  const speedLabel = Number.isInteger(speed) ? String(speed) : speed.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `🎬 O vídeo tem *${durationLabel} segundos*, acima do limite de *${VIDEO_STICKER_MAX_SECONDS} segundos* para figurinhas. Vou acelerá-lo em *${speedLabel}x* para caber no limite, mantendo o vídeo inteiro.\n\nSe não quiser a figurinha acelerada, envie um vídeo de até *${VIDEO_STICKER_MAX_SECONDS} segundos*.`;
}

async function processMedia(sock, msg, content, jid, author, stickerCount, interval = null) {
  // Também protege o Auto-Sticker e chamadas diretas que não passam por handleSticker.
  if (isViewOnceMessage(msg?.message) || isViewOnceMessage(content)) {
    await avisarVisualizacaoUnica(sock, msg, jid);
    return;
  }

  const imageMsg = content.imageMessage;
  const videoMsg = content.videoMessage;
  if (!imageMsg && !videoMsg) return;

  let buffer;
  try {
    buffer = await downloadWhatsappMedia(msg, {
      media: imageMsg || videoMsg,
      maxBytes: imageMsg ? MAX_IMAGE_BYTES : undefined,
      context: { logger, reuploadRequest: sock.updateMediaMessage },
    });
  } catch (error) {
    logError('processMedia', error, 'Falha ao baixar mídia do WhatsApp');
    await sock.sendMessage(jid, { text: '❌ ' + (error instanceof MediaInputError ? error.message : 'Não consegui baixar a mídia. Tente reenviar.') }, { quoted: msg });
    return;
  }

  if (!buffer || buffer.length === 0) {
    await sock.sendMessage(jid, { text: '❌ Mídia vazia. Tente reenviar.' }, { quoted: msg });
    return;
  }
  if (imageMsg && (!isSupportedRasterImage(buffer))) {
    await sock.sendMessage(jid, {
      text: '⚠️ Imagem não suportada. Envie JPEG, PNG, GIF ou WebP de até 25 MB.',
    }, { quoted: msg });
    return;
  }

  const senderJid = msg.key.participant || msg.key.remoteJid;
  let sticker = null;

  if (interval) {
    try {
      const result=await require('../../services/tico-media/sticker-studio').renderStudio({visual:buffer,audio:null,mode:'silent',soundSource:'none',appearance:{fit:'contain'},interval,audioInterval:null});
      sticker=result.sticker;
    } catch(error) {
      await sock.sendMessage(jid,{text:'❌ '+(error instanceof MediaInputError?error.message:'Não consegui criar a figurinha desse trecho.')},{quoted:msg});return;
    }
  } else if (videoMsg) {
    const durSec = Number(videoMsg.seconds) || 0;

    try {
      sticker = await videoToStickerBuffer(
        buffer,
        detectExt(buffer),
        durSec,
        VIDEO_STICKER_MAX_SECONDS,
        async (actualDuration) => {
          const notice = getVideoAccelerationNotice(actualDuration);
          if (notice) await sock.sendMessage(jid, { text: notice }, { quoted: msg });
        }
      );
      if (!sticker || sticker.length < 100) {
        console.log('⚠️ Tentando fallback convertVideoToSticker...');
        sticker = await convertVideoToSticker(buffer, durSec);
      }
    } catch (e) {
      if (e instanceof MediaInputError) {
        await sock.sendMessage(jid, { text: '⏳ ' + e.message }, { quoted: msg });
        return;
      }
      logError('processMedia', e, 'Falha na conversão inicial de vídeo');
      if (e.code === 'VIDEO_TOO_LONG' || e.message?.startsWith('VIDEO_TOO_LONG:')) {
        await sock.sendMessage(jid, {
          text: `⚠️ O vídeo ultrapassa o limite de *${VIDEO_INPUT_MAX_SECONDS} segundos*. Envie um vídeo mais curto.`,
        }, { quoted: msg });
        return;
      }
      try {
        sticker = await convertVideoToSticker(buffer, durSec);
      } catch (fallbackError) {
        logError('processMedia', fallbackError, 'Falha também na conversão alternativa de vídeo');
        if (fallbackError.code === 'VIDEO_TOO_LONG' || fallbackError.message?.startsWith('VIDEO_TOO_LONG:')) {
          await sock.sendMessage(jid, {
            text: `⚠️ O vídeo ultrapassa o limite de *${VIDEO_INPUT_MAX_SECONDS} segundos*. Envie um vídeo mais curto.`,
          }, { quoted: msg });
          return;
        }
        const detail = fallbackError.code === 'STICKER_TOO_LARGE'
          ? 'Mesmo após a compressão, a figurinha ultrapassou 1 MB. Envie um vídeo mais curto ou com menos movimento.'
          : `Não consegui converter o vídeo para figurinha. Tente outro vídeo com até ${VIDEO_INPUT_MAX_SECONDS} segundos.`;
        await sock.sendMessage(jid, { text: '❌ ' + detail }, { quoted: msg });
        return;
      }
    }
  } else {
    try {
      sticker = await convertImageToSticker(buffer);
    } catch (e) {
      console.log('⚠️ Tentativa 1 falhou, normalizando imagem...', e.message);
      try {
        const normalized = await sharp(buffer, { limitInputPixels: 16_000_000 })
          .rotate()
          .flatten({ background: { r: 255, g: 255, b: 255 } })
          .resize(384, 384, { fit: 'fill' })
          .webp({ quality: 85 })
          .toBuffer();
        sticker = await convertImageToSticker(normalized);
      } catch (fallbackError) {
        logError('processMedia', fallbackError, 'Falha ao normalizar e converter imagem');
        await sock.sendMessage(jid, { text: '❌ Erro ao converter imagem. Tente outro arquivo.' }, { quoted: msg });
        return;
      }
    }
  }

  if (!sticker || sticker.length < 100) {
    await sock.sendMessage(jid, { text: '❌ Não consegui gerar a figurinha. Tente outro arquivo.' }, { quoted: msg });
    return;
  }
  if (videoMsg && sticker.length > VIDEO_STICKER_MAX_BYTES) {
    await sock.sendMessage(jid, {
      text: '❌ A figurinha de vídeo ainda ultrapassou 1 MB após a conversão. Envie um vídeo mais curto ou com menos movimento.',
    }, { quoted: msg });
    return;
  }

  if (senderJid) registrarSticker(senderJid, jid, stickerCount);

  try {
    await sock.sendMessage(jid, createStickerMessage(sticker, msg, author));
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
  } catch (e) {
    logError('processMedia', e, 'Falha ao enviar figurinha ao WhatsApp');
    await sock.sendMessage(jid, { text: '❌ Não consegui enviar a figurinha.' }, { quoted: msg });
  }

  console.log(`✅ Figurinha enviada! (${(sticker.length / 1024).toFixed(0)}KB)`);
}

// ═══════════════════════════════════════════════════════════════
// ─── !desfig / !toimg ─────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════


async function muxStickerAudioIntoVideo(videoBuffer, audioBuffer, audioMimetype = 'audio/ogg') {
  const ffmpegBin = resolveFfmpegBin();
  const id = crypto.randomUUID();
  const videoPath = path.join(os.tmpdir(), id + '_video.mp4');
  const audioExt = /mpeg|mp3/i.test(audioMimetype) ? 'mp3'
    : /mp4|m4a|aac/i.test(audioMimetype) ? 'm4a'
      : /webm/i.test(audioMimetype) ? 'webm' : 'ogg';
  const audioPath = path.join(os.tmpdir(), id + '_audio.' + audioExt);
  const outputPath = path.join(os.tmpdir(), id + '_with_audio.mp4');

  try {
    fs.writeFileSync(videoPath, videoBuffer);
    fs.writeFileSync(audioPath, audioBuffer);

    await new Promise((resolve, reject) => {
      execFile(ffmpegBin, [
        '-y',
        '-i', videoPath,
        '-i', audioPath,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-ar', '48000',
        '-shortest',
        '-movflags', '+faststart',
        '-map_metadata', '-1',
        outputPath,
      ], { timeout: 60000, windowsHide: true }, (error, _stdout, stderr) => {
        if (error) {
          error.stderr = String(stderr || '');
          reject(error);
          return;
        }
        resolve();
      });
    });

    const result = fs.readFileSync(outputPath);
    if (result.length < 100 || result.toString('ascii', 4, 8) !== 'ftyp') {
      throw new Error('O MP4 com áudio gerado é inválido.');
    }
    return result;
  } finally {
    for (const file of [videoPath, audioPath, outputPath]) {
      try { fs.unlinkSync(file); } catch { /* ignore */ }
    }
  }
}

async function animatedWebpToMp4Buffer(buffer, outputSize = 512) {
  const ffmpegBin = resolveFfmpegBin();
  const id = crypto.randomUUID();
  const framesDir = path.join(os.tmpdir(), id + '_frames');
  const concatPath = path.join(framesDir, 'frames.txt');
  const outputPath = path.join(os.tmpdir(), id + '_animated.mp4');

  try {
    // Não usar animated:true aqui: o Sharp empilha todos os quadros na altura
    // da imagem virtual e o limite passa a contar a animação inteira como uma só imagem.
    const meta = await sharp(buffer, {
      limitInputPixels: ANIMATED_WEBP_MAX_FRAME_PIXELS,
    }).metadata();

    const pages = Math.max(1, Number(meta.pages) || 1);
    const frameWidth = Number(meta.width) || 0;
    const frameHeight = Number(meta.pageHeight) || Number(meta.height) || 0;
    const pixelsPerFrame = frameWidth * frameHeight;

    if (pages < 2) {
      const error = new Error('O WebP não contém quadros animados.');
      error.code = 'ANIMATED_WEBP_NOT_ANIMATED';
      throw error;
    }
    if (pages > ANIMATED_WEBP_MAX_FRAMES) {
      const error = new Error('A animação ultrapassa o limite seguro de quadros.');
      error.code = 'ANIMATED_WEBP_TOO_MANY_FRAMES';
      throw error;
    }
    if (!pixelsPerFrame || pixelsPerFrame > ANIMATED_WEBP_MAX_FRAME_PIXELS) {
      const error = new Error('Cada quadro ultrapassa o limite seguro de pixels.');
      error.code = 'ANIMATED_WEBP_FRAME_TOO_LARGE';
      throw error;
    }
    if (pixelsPerFrame * pages > ANIMATED_WEBP_MAX_TOTAL_PIXELS) {
      const error = new Error('A animação ultrapassa o limite seguro de processamento.');
      error.code = 'ANIMATED_WEBP_TOTAL_TOO_LARGE';
      throw error;
    }

    const sourceDelays = Array.isArray(meta.delay) ? meta.delay : [];
    const delays = Array.from({ length: pages }, (_, index) => {
      const delay = Number(sourceDelays[index]);
      return Number.isFinite(delay) && delay > 0 ? Math.max(10, Math.round(delay)) : 100;
    });
    const totalDurationMs = delays.reduce((total, delay) => total + delay, 0);
    if (totalDurationMs > ANIMATED_WEBP_MAX_DURATION_MS) {
      const error = new Error('A duração da animação ultrapassa o limite seguro de conversão.');
      error.code = 'ANIMATED_WEBP_TOO_LONG';
      throw error;
    }

    fs.mkdirSync(framesDir, { recursive: true });
    const frameFiles = [];

    for (let index = 0; index < pages; index += 1) {
      const filename = 'f_' + String(index).padStart(4, '0') + '.png';
      const frameBuffer = await sharp(buffer, {
        page: index,
        pages: 1,
        limitInputPixels: ANIMATED_WEBP_MAX_FRAME_PIXELS,
      })
        .resize(outputSize, outputSize, { fit: 'fill' })
        .png()
        .toBuffer();

      fs.writeFileSync(path.join(framesDir, filename), frameBuffer);
      frameFiles.push(filename);
    }

    // O concat demuxer mantém os atrasos originais do WebP. Repetimos o último
    // quadro para que o FFmpeg respeite também a duração do último frame.
    const concatLines = [];
    for (let index = 0; index < frameFiles.length; index += 1) {
      concatLines.push("file '" + frameFiles[index] + "'");
      concatLines.push('duration ' + (delays[index] / 1000).toFixed(6));
    }
    concatLines.push("file '" + frameFiles[frameFiles.length - 1] + "'");
    fs.writeFileSync(concatPath, concatLines.join('\n') + '\n', 'utf8');

    await new Promise((resolve, reject) => {
      execFile(ffmpegBin, [
        '-y',
        '-f', 'concat',
        '-safe', '0',
        '-i', concatPath,
        '-fps_mode', 'vfr',
        '-t', (totalDurationMs / 1000).toFixed(6),
        '-an',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '23',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        '-map_metadata', '-1',
        outputPath,
      ], { timeout: 60_000, windowsHide: true }, (error, _stdout, stderr) => {
        if (error) {
          error.stderr = String(stderr || '');
          reject(error);
          return;
        }
        resolve();
      });
    });

    if (!fs.existsSync(outputPath)) {
      throw new Error('O FFmpeg não gerou o MP4 da figurinha.');
    }
    const result = fs.readFileSync(outputPath);
    if (result.length < 100 || result.toString('ascii', 4, 8) !== 'ftyp') {
      throw new Error('O MP4 reconstruído a partir da figurinha é inválido.');
    }

    console.log('📹 WebP animado reconstruído: ' + pages + ' quadros, ' +
      (totalDurationMs / 1000).toFixed(2) + 's');
    return result;
  } finally {
    try { fs.rmSync(framesDir, { recursive: true, force: true }); } catch { /* ignora */ }
    try { fs.unlinkSync(outputPath); } catch { /* ignora */ }
  }
}


async function handleDesfig(sock, msg, content, jid) {
  const contextInfo = content.extendedTextMessage?.contextInfo;
  const quoted      = contextInfo?.quotedMessage;

  if (!quoted?.stickerMessage) {
    await sock.sendMessage(jid, { text: '⚠️ Responda a uma *figurinha* com !desfig.' }, { quoted: msg });
    return;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  const buffer = await downloadMediaMessage(
    buildQuotedMsg(jid, contextInfo, quoted),
    'buffer', {},
    { logger, reuploadRequest: sock.updateMediaMessage }
  );
  if (!buffer || buffer.length > 25 * 1024 * 1024 || !isSupportedRasterImage(buffer)
      || buffer.toString('ascii', 8, 12) !== 'WEBP') {
    await sock.sendMessage(jid, { text: '⚠️ Figurinha WebP inválida ou muito grande.' }, { quoted: msg });
    return;
  }

  // ✅ FIX: NÃO confiar no campo isAnimated do metadata — alguns clientes
  // WhatsApp não o enviam corretamente. Detectamos direto no buffer.
  const isAnimated = isAnimatedWebp(buffer);
  console.log(`🔍 desfig: isAnimated(metadata)=${quoted.stickerMessage.isAnimated} | isAnimated(buffer)=${isAnimated}`);

  if (isAnimated) {
    let videoBuffer;
    try {
      videoBuffer = await animatedWebpToMp4Buffer(buffer, 512);
    } catch (error) {
      console.log('❌ desfig: falha ao reconstruir WebP animado:', error.message);
      await sock.sendMessage(jid, {
        text: error.code === 'ANIMATED_WEBP_TOO_MANY_FRAMES' ||
          error.code === 'ANIMATED_WEBP_TOTAL_TOO_LARGE' ||
          error.code === 'ANIMATED_WEBP_TOO_LONG'
          ? '⚠️ Essa figurinha tem uma animação grande demais para converter. Tente uma versão mais curta.'
          : '⚠️ Não consegui reconstruir o vídeo dessa figurinha.',
      }, { quoted: msg });
      return;
    }

    let outputVideo = videoBuffer;
    const embeddedAudio = quoted.stickerMessage.audioMessage;
    if (embeddedAudio) {
      try {
        const audioMsg = buildQuotedMsg(jid, contextInfo, { audioMessage: embeddedAudio });
        const audioBuffer = await downloadMediaMessage(
          audioMsg,
          'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage }
        );
        if (!audioBuffer || audioBuffer.length < 100) {
          throw new Error('O áudio incorporado na figurinha está vazio.');
        }
        outputVideo = await muxStickerAudioIntoVideo(
          videoBuffer,
          audioBuffer,
          embeddedAudio.mimetype || 'audio/ogg'
        );
        console.log('🔊 desfig: áudio incorporado ao MP4 (' +
          (audioBuffer.length / 1024).toFixed(0) + 'KB)');
      } catch (error) {
        console.error('❌ desfig: falha ao recuperar/juntar o áudio da figurinha:', error.message);
        await sock.sendMessage(jid, {
          text: '⚠️ Consegui reconstruir o vídeo, mas não consegui recuperar ou juntar o áudio desta figurinha sonora. Tente novamente.',
        }, { quoted: msg });
        return;
      }
    }

    await sock.sendMessage(jid, {
      video: outputVideo,
      mimetype: 'video/mp4',
      caption: embeddedAudio ? '🎬🔊 Vídeo da figurinha com áudio!' : '🎬 Vídeo da figurinha!',
    }, { quoted: msg });
  } else {
    const jpegBuffer = await sharp(buffer, { limitInputPixels: 16_000_000 }).jpeg({ quality: 90 }).toBuffer();
    const embeddedAudio = quoted.stickerMessage.audioMessage;
    let audioBuffer = null;
    let audioError = null;

    if (embeddedAudio) {
      try {
        const audioMsg = buildQuotedMsg(jid, contextInfo, { audioMessage: embeddedAudio });
        const downloadedAudio = await downloadMediaMessage(
          audioMsg,
          'buffer', {},
          { logger, reuploadRequest: sock.updateMediaMessage }
        );
        audioBuffer = Buffer.isBuffer(downloadedAudio)
          ? downloadedAudio
          : Buffer.from(downloadedAudio || []);
        if (!audioBuffer.length) {
          throw new Error('O áudio incorporado na figurinha está vazio.');
        }
      } catch (error) {
        audioError = error;
        console.error('❌ desfig: falha ao recuperar o áudio da figurinha de imagem:', error.message);
      }
    }

    await sock.sendMessage(jid, {
      image: jpegBuffer, mimetype: 'image/jpeg', caption: '🖼️ Imagem da figurinha!',
    }, { quoted: msg });

    if (audioBuffer) {
      await sock.sendMessage(jid, {
        audio: audioBuffer,
        mimetype: embeddedAudio.mimetype || 'audio/ogg; codecs=opus',
        ptt: Boolean(embeddedAudio.ptt),
        ...(Number(embeddedAudio.seconds) > 0 ? { seconds: Number(embeddedAudio.seconds) } : {}),
      }, { quoted: msg });
      console.log('🔊 desfig: áudio da figurinha de imagem enviado separadamente (' +
        (audioBuffer.length / 1024).toFixed(0) + 'KB)');
    } else if (audioError) {
      await sock.sendMessage(jid, {
        text: '⚠️ Enviei a imagem da figurinha, mas não consegui recuperar o áudio incorporado.',
      }, { quoted: msg });
    }
  }
}

async function handleToImg(sock, msg, content, jid) {
  return handleDesfig(sock, msg, content, jid);
}

// ═══════════════════════════════════════════════════════════════
// ─── !togif ───────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleToGif(sock, msg, content, jid) {
  const contextInfo = content.extendedTextMessage?.contextInfo;
  const quoted      = contextInfo?.quotedMessage;

  if (!quoted?.stickerMessage) {
    await sock.sendMessage(jid, { text: '⚠️ Responda a uma *figurinha animada* com !togif.' }, { quoted: msg });
    return;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  const buffer = await downloadMediaMessage(
    buildQuotedMsg(jid, contextInfo, quoted),
    'buffer', {},
    { logger, reuploadRequest: sock.updateMediaMessage }
  );
  if (!buffer || buffer.length > 25 * 1024 * 1024 || !isSupportedRasterImage(buffer)
      || buffer.toString('ascii', 8, 12) !== 'WEBP') {
    await sock.sendMessage(jid, { text: '⚠️ Figurinha WebP inválida ou muito grande.' }, { quoted: msg });
    return;
  }

  // ✅ FIX: detecta animação pelo buffer, não pelo metadata
  if (!isAnimatedWebp(buffer)) {
    await sock.sendMessage(jid, { text: '⚠️ Essa figurinha não é animada.' }, { quoted: msg });
    return;
  }

  let videoBuffer;
  try {
    videoBuffer = await animatedWebpToMp4Buffer(buffer, 384);
  } catch (error) {
    console.log('❌ togif: falha ao reconstruir WebP animado:', error.message);
    await sock.sendMessage(jid, {
      text: '⚠️ Não consegui converter essa figurinha animada. Ela pode ser grande ou complexa demais.',
    }, { quoted: msg });
    return;
  }

  await sock.sendMessage(jid, {
    video: videoBuffer,
    mimetype: 'video/mp4',
    gifPlayback: true,
    caption: '🎞️ GIF da figurinha!',
  }, { quoted: msg });
}

// (comando !roubar removido)

// ═══════════════════════════════════════════════════════════════
// ─── !estourar ────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

// ✅ Limite de duração — mesmo padrão do !audio (290s ≈ 4:50min).
// Checado ANTES do download, usando o campo "seconds" que o próprio
// WhatsApp já envia nos metadados do áudio — sem custo extra.
const MAX_DURATION_ESTOURAR = 290; // segundos

async function handleEstourar(sock, msg, content, jid) {
  const contextInfo = content.extendedTextMessage?.contextInfo;
  const quoted      = contextInfo?.quotedMessage;
  const textMsg     = content.conversation || content.extendedTextMessage?.text || '';

  const audioMsg = quoted?.audioMessage || quoted?.pttMessage;
  if (!audioMsg) {
    await sock.sendMessage(jid, {
      text: '⚠️ Responda a um *áudio* com *!estourar*.\nEx: *!estourar 80* _(padrão: 20x | máx: 100)_',
    }, { quoted: msg });
    return;
  }

  // ── Checar duração antes de baixar/processar ──────────────────
  const duracao = Number(audioMsg.seconds) || 0;
  if (duracao > MAX_DURATION_ESTOURAR) {
    const fmt = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    await sock.sendMessage(jid, {
      text:
        `❌ *Áudio muito longo!*\n\n` +
        `⏱️ Duração do áudio: *${fmt(duracao)}*\n` +
        `📏 Limite máximo: *${fmt(MAX_DURATION_ESTOURAR)}*\n\n` +
        `_Responda a um áudio mais curto._`,
    }, { quoted: msg });
    return;
  }

  const match  = textMsg.match(/estourar\s+(\d+)/i);
  const volume = Math.max(1, Math.min(100, match ? parseInt(match[1], 10) : 20));

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  let audioBuffer;
  try {
    audioBuffer = await downloadMediaMessage(
      buildQuotedMsg(jid, contextInfo, quoted),
      'buffer',
      {},
      { logger, reuploadRequest: sock.updateMediaMessage }
    );
  } catch (err) {
    console.error('[estourar] Erro no download do áudio:', err.message);
    await sock.sendMessage(jid, { text: '❌ Não foi possível baixar o áudio. Tente novamente.' }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
    return;
  }

  const ffmpegBin = resolveFfmpegBin();
  const tmpId     = crypto.randomUUID();

  // ── Detectar extensão correta pelo mimetype ──────────────────
  const mimetype = audioMsg.mimetype || '';
  const inExt    = mimetype.includes('mp4') ? 'mp4'
                 : mimetype.includes('mp3') || mimetype.includes('mpeg') ? 'mp3'
                 : mimetype.includes('webm') ? 'webm'
                 : 'ogg';

  const inPath  = path.join(os.tmpdir(), `${tmpId}_in.${inExt}`);
  const outPath = path.join(os.tmpdir(), `${tmpId}_out.ogg`);

  const cleanup = () => {
    for (const f of [inPath, outPath]) {
      try { fs.unlinkSync(f); } catch { /* ignora */ }
    }
  };

  fs.writeFileSync(inPath, audioBuffer);

  const ok = await new Promise((resolve) => {
    execFile(
      ffmpegBin,
      [
        '-y', '-i', inPath,
        '-filter:a', `volume=${volume}`,
        '-c:a', 'libopus',
        '-b:a', '128k',       // aumentado para evitar truncamento
        '-vn',
        '-map_metadata', '-1',
        '-f', 'ogg',          // forçar formato OGG explicitamente
        outPath,
      ],
      { timeout: 60000 },     // aumentado para áudios longos
      (err) => {
        if (err) console.error('[estourar] FFmpeg erro:', err.message);
        resolve(!err);
      }
    );
  });

  if (!ok || !fs.existsSync(outPath)) {
    cleanup();
    await sock.sendMessage(jid, { text: '❌ Não foi possível processar o áudio. Tente novamente.' }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
    return;
  }

  const outBuffer = fs.readFileSync(outPath);
  cleanup();

  try {
    await sock.sendMessage(jid, {
      audio:    outBuffer,
      mimetype: 'audio/ogg; codecs=opus',
      ptt:      true,
    }, { quoted: msg });

    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
  } catch (err) {
    console.error('[estourar] Erro ao enviar áudio:', err.message);
    await sock.sendMessage(jid, { text: '❌ Áudio processado, mas falhou ao enviar.' }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
  }
}
// ═══════════════════════════════════════════════════════════════
// ─── !brat / !figtexto ────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleBrat(sock, msg, jid, caption, getPrefix, stickerCount, author) {
  const P    = getPrefix(jid);
  const text = caption.replace(/^[!.,\/]brat\s*/i, '').trim();

  if (!text) {
    await sock.sendMessage(jid, {
      text: `⚠️ Digite um texto!\nEx: *${P}brat seu texto aqui*`,
    }, { quoted: msg });
    return false;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  try {
    const sticker   = await convertBratSticker(text);
    const senderJid = msg.key.participant || msg.key.remoteJid;
    if (senderJid) registrarSticker(senderJid, jid, stickerCount);
    await sock.sendMessage(jid, createStickerMessage(sticker, msg, author));
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
    return true;
  } catch (err) {
    console.error('[brat] Erro ao gerar sticker:', err.message);
    await sock.sendMessage(jid, { text: '❌ Erro ao gerar o sticker. Tente novamente.' }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
    return false;
  }
}

// !figtexto
async function handleFigtexto(sock, msg, jid, caption, getPrefix, stickerCount, author) {
  const P    = getPrefix(jid);
  const text = caption.replace(/^[!.,\/]figtexto\s*/i, '').trim();

  if (!text) {
    await sock.sendMessage(jid, {
      text: `⚠️ Digite um texto!\nEx: *${P}figtexto seu texto aqui*`,
    }, { quoted: msg });
    return false;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  try {
    const sticker   = await convertTextoSticker(text);
    const senderJid = msg.key.participant || msg.key.remoteJid;
    if (senderJid) registrarSticker(senderJid, jid, stickerCount);
    await sock.sendMessage(jid, createStickerMessage(sticker, msg, author));
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
    return true;
  } catch (err) {
    console.error('[figtexto] Erro ao gerar sticker:', err.message);
    await sock.sendMessage(jid, { text: '❌ Erro ao gerar o sticker. Tente novamente.' }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
    return false;
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !attp / !attp2 / !attp3 ──────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleAttp(sock, msg, jid, caption, getPrefix, stickerCount, versao = 1, author) {
  const P = getPrefix(jid);
  const cmd = versao === 2 ? 'attp2' : versao === 3 ? 'attp3' : 'attp';
  const text = caption.replace(new RegExp(`^[!.,\\/]*${cmd}\\s*`, 'i'), '').trim();

  if (!text) {
    await sock.sendMessage(jid, {
      text: `⚠️ Escreva a frase que deseja colocar na figurinha.\nEx: *${P}${cmd} Bom dia galera!*`,
    }, { quoted: msg });
    return false;
  }

  if (Array.from(text).length > 80) {
    await sock.sendMessage(jid, {
      text: '⚠️ Use até 80 caracteres para a figurinha ficar legível.',
    }, { quoted: msg });
    return false;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  const senderJid = msg.key.participant || msg.key.remoteJid;
  const registerSticker = () => {
    if (senderJid) registrarSticker(senderJid, jid, stickerCount);
  };

  // O terceiro estilo é produzido localmente e não depende de API externa.
  if (versao === 3) {
    try {
      const sticker = await convertAttp3Sticker(text);
      await sock.sendMessage(jid, createStickerMessage(sticker, msg, author));
      registerSticker();
      await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
      return true;
    } catch (err) {
      console.error('[attp3] Falha ao gerar animação local:', err.message);
      await sock.sendMessage(jid, { text: '❌ Não consegui gerar a figurinha animada agora. Tente novamente mais tarde.' }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
      return false;
    }
  }

  try {
    const endpoint = versao === 1 ? 'textsticker' : 'textsticker2';
    const url = `https://api.lolhuman.xyz/api/${endpoint}?apikey=galanggg&text=${encodeURIComponent(text)}`;
    const buf = await fetchBuffer(url);

    if (!buf || buf.length < 100) throw new Error('Buffer inválido ou vazio');
    if (!isAnimatedWebp(buf)) throw new Error('A API não retornou um WebP animado válido');

    await sock.sendMessage(jid, createStickerMessage(buf, msg, author));
    registerSticker();
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
    return true;
  } catch (err) {
    console.error(`[${cmd}] API falhou; tentando gerar animação local:`, err.message);
    await sock.sendMessage(jid, { react: { text: '', key: msg.key } });

    try {
      const sticker = await convertAttp3Sticker(text);
      await sock.sendMessage(jid, createStickerMessage(sticker, msg, author));
      registerSticker();
      await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
      return true;
    } catch (fallbackErr) {
      console.error(`[${cmd}] Fallback animado falhou:`, fallbackErr.message);
      await sock.sendMessage(jid, {
        text: '❌ Não consegui gerar a figurinha animada agora. Tente novamente mais tarde.',
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
      return false;
    }
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !qc / !qc2 ───────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleQc(sock, msg, jid, caption, getPrefix, stickerCount, versao = 1, author) {
  const P   = getPrefix(jid);
  const cmd = versao === 2 ? 'qc2' : 'qc';
  const text = caption.replace(new RegExp(`^[!.,\\/]*${cmd}\\s*`, 'i'), '').trim();

  if (!text) {
    await sock.sendMessage(jid, {
      text: `⚠️ Digite um texto!\nEx: *${P}${cmd} Frase aqui*`,
    }, { quoted: msg });
    return;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  try {
    const bgColor  = versao === 1 ? '#1a1a2e' : '#2d1b69';
    const txtColor = versao === 1 ? '#e0e0e0' : '#f8c6ff';
    const acColor  = versao === 1 ? '#e94560' : '#c084fc';

    // ── Quebra em linhas de até 28 caracteres (sem cortar palavras)
    const words = text.split(' ');
    const lines = [];
    let cur = '';
    for (const w of words) {
      if (cur && (cur + ' ' + w).length > 28) {
        lines.push(cur.trim());
        cur = w;
      } else {
        cur = cur ? cur + ' ' + w : w;
      }
    }
    if (cur.trim()) lines.push(cur.trim());

    // ── Limita o número de linhas para não gerar imagens absurdas
    const MAX_LINES = 15;
    if (lines.length > MAX_LINES) {
      lines.length = MAX_LINES;
      lines[MAX_LINES - 1] = lines[MAX_LINES - 1].slice(0, 25).trim() + '...';
    }

    const lineHeight = 38;
    const padding    = 80;
    const h          = Math.max(200, lines.length * lineHeight + padding);

    // ── Escapar caracteres especiais XML
    const escape = (s) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    // ── Centraliza o bloco de texto verticalmente
    const blockHeight = lines.length * lineHeight;
    const startY      = (h - blockHeight) / 2 + lineHeight * 0.7;

    const textSvgLines = lines
      .map((l, i) =>
        `<text x="256" y="${startY + i * lineHeight}" font-family="Arial, sans-serif" font-size="24" fill="${txtColor}" text-anchor="middle">${escape(l)}</text>`
      )
      .join('\n    ');

    const svg = `<svg width="512" height="${h}" xmlns="http://www.w3.org/2000/svg">
  <rect width="512" height="${h}" rx="20" fill="${bgColor}"/>
  <rect x="20" y="20" width="6" height="${h - 40}" rx="3" fill="${acColor}"/>
  ${textSvgLines}
</svg>`;

    const imgBuf    = await sharp(Buffer.from(svg)).resize(512, h).webp().toBuffer();
    const sticker   = await convertImageToSticker(imgBuf);
    const senderJid = msg.key.participant || msg.key.remoteJid;
    if (senderJid) registrarSticker(senderJid, jid, stickerCount);
    await sock.sendMessage(jid, createStickerMessage(sticker, msg, author));
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
  } catch (err) {
    console.error(`[${cmd}] Erro ao gerar sticker:`, err.message);
    await sock.sendMessage(jid, { text: '❌ Erro ao gerar o sticker. Tente novamente.' }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !emojimix ────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleEmojiMix(sock, msg, jid, caption, getPrefix, stickerCount, author) {
  const P     = getPrefix(jid);
  const args  = caption.replace(/^[!.,\/]*emojimix\s*/i, '').trim();
  const parts = args.split('+').map(s => s.trim()).filter(Boolean);

  if (parts.length < 2) {
    await sock.sendMessage(jid, {
      text: `⚠️ Use: *${P}emojimix 😀+😎*`,
    }, { quoted: msg });
    return;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  const cp1 = parts[0].codePointAt(0)?.toString(16);
  const cp2 = parts[1].codePointAt(0)?.toString(16);

  if (!cp1 || !cp2) {
    await sock.sendMessage(jid, { text: '⚠️ Envie emojis válidos!' }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
    return;
  }

  // A Emoji Kitchen tem datas de lançamento diferentes — tenta as principais
  const dates = ['20201001', '20211115', '20220406', '20220815', '20230301'];

  // Combinações possíveis: ordem normal e invertida, pasta baseada no primeiro emoji
  const combos = [
    { folder: cp1, pair: `u${cp1}_u${cp2}` },
    { folder: cp2, pair: `u${cp2}_u${cp1}` },
  ];

  let buf = null;

  outer:
  for (const date of dates) {
    for (const combo of combos) {
      try {
        const url = `https://www.gstatic.com/android/keyboard/emojikitchen/${date}/u${combo.folder}/${combo.pair}.png`;
        buf = await fetchBuffer(url);
        if (buf && buf.length > 100) break outer;
      } catch {
        // tenta próxima combinação/data
      }
    }
  }

  if (!buf || buf.length <= 100) {
    await sock.sendMessage(jid, {
      text: '❌ Não foi possível misturar esses emojis. Tente outra combinação!',
    }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
    return;
  }

  try {
    const sticker   = await convertImageToSticker(buf);
    const senderJid = msg.key.participant || msg.key.remoteJid;
    if (senderJid) registrarSticker(senderJid, jid, stickerCount);
    await sock.sendMessage(jid, createStickerMessage(sticker, msg, author));
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
  } catch (err) {
    console.error('[emojimix] Erro ao converter sticker:', err.message);
    await sock.sendMessage(jid, { text: '❌ Erro ao gerar o sticker.' }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── !emoji ───────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleEmoji(sock, msg, jid, caption, getPrefix, stickerCount, author) {
  const P    = getPrefix(jid);
  const args = caption.replace(/^[!.,\/]*emoji\s*/i, '').trim();

  if (!args) {
    await sock.sendMessage(jid, {
      text: `⚠️ Use: *${P}emoji 😀* ou *${P}emoji 😀/apple*`,
    }, { quoted: msg });
    return;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  const [emojiPart, provider = 'twitter'] = args.split('/').map(s => s.trim());

  // ── Extrai TODOS os code points do emoji (suporta ZWJ, variação, tom de pele, bandeiras)
  const codePoints = [...emojiPart]
    .map(ch => ch.codePointAt(0))
    .filter(Boolean)
    // remove o seletor de variação (FE0F), que normalmente não entra no nome do arquivo
    .filter(cp => cp !== 0xFE0F)
    .map(cp => cp.toString(16));

  if (codePoints.length === 0) {
    await sock.sendMessage(jid, { text: '⚠️ Emoji inválido!' }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
    return;
  }

  const cpHyphen   = codePoints.join('-');  // ex: twemoji multi-codepoint
  const cpUnderscore = codePoints.join('_'); // ex: noto/google multi-codepoint
  const cpSingle   = codePoints[0];          // primeiro code point (fallback / apple)

  // URLs por provedor (com fallback para twitter)
  const urls = {
    apple:   `https://em-content.zobj.net/source/apple/354/${cpSingle}.png`,
    twitter: `https://cdn.jsdelivr.net/npm/twemoji@14.0.2/assets/72x72/${cpHyphen}.png`,
    google:  `https://fonts.gstatic.com/s/e/notoemoji/latest/${cpUnderscore}/emoji.svg`,
  };
  const url = urls[provider] || urls.twitter;

  try {
    const buf = await fetchBuffer(url);

    if (!buf || buf.length < 100) throw new Error('Imagem inválida ou vazia');

    const sticker   = await convertImageToSticker(buf);
    const senderJid = msg.key.participant || msg.key.remoteJid;
    if (senderJid) registrarSticker(senderJid, jid, stickerCount);
    await sock.sendMessage(jid, createStickerMessage(sticker, msg, author));
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
  } catch (err) {
    console.error('[emoji] Erro:', err.message);
    await sock.sendMessage(jid, {
      text: `❌ Não encontrei esse emoji${provider !== 'twitter' ? ` no provedor *${provider}*` : ''}. Tente outro!`,
    }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── PESQUISA DE FIGURINHAS ANIMADAS (GIPHY) ──────────────────
// ═══════════════════════════════════════════════════════════════

const PESQUISA_FIG_MAX_RESULTS = 5;
const PESQUISA_FIG_MAX_QUERY_LENGTH = 50;
const PESQUISA_FIG_MAX_MEDIA_BYTES = 12 * 1024 * 1024;
const FIG_CATEGORIA_SEARCH_LIMIT = 20;
const FIG_CATEGORIA_RECENT_LIMIT = 10;
const GIPHY_SEARCH_ENDPOINT = 'https://api.giphy.com/v1/gifs/search';
const GIPHY_MEDIA_ALLOWED_HOSTS = ['giphy.com', '.giphy.com'];

const figurinhasRecentesPorBusca = new Map();

const DEFAULT_PESQUISA_FIG_DEPS = {
  fetchJson,
  fetchBuffer,
  videoToStickerBuffer,
  convertVideoToSticker,
  registrarSticker,
  random: Math.random,
  delay: ms => new Promise(resolve => setTimeout(resolve, ms)),
};
const pesquisaFigDeps = { ...DEFAULT_PESQUISA_FIG_DEPS };

function setPesquisaFigDependencies(overrides = {}) {
  for (const key of Object.keys(DEFAULT_PESQUISA_FIG_DEPS)) {
    if (typeof overrides[key] === 'function') pesquisaFigDeps[key] = overrides[key];
  }
}

function resetPesquisaFigDependencies() {
  Object.assign(pesquisaFigDeps, DEFAULT_PESQUISA_FIG_DEPS);
  figurinhasRecentesPorBusca.clear();
}

function parsePesquisaFigInput(caption, prefix) {
  const source = String(caption || '');
  const command = 'pesquisafig';
  const customPrefix = typeof prefix === 'string' ? prefix : '';
  const expectedStart = customPrefix + command;
  let raw = source;

  if (
    customPrefix &&
    source.toLowerCase().startsWith(expectedStart.toLowerCase()) &&
    (source.length === expectedStart.length || /\s/.test(source[expectedStart.length]))
  ) {
    raw = source.slice(expectedStart.length);
  } else {
    raw = source.replace(/^[!.,/]*pesquisafig\b/i, '');
  }

  raw = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  const args = raw ? raw.split(/\s+/) : [];
  let quantity = 1;
  let invalidQuantity = false;

  if (args.length > 1 && /^\d{1,2}$/.test(args[args.length - 1])) {
    const requested = Number(args[args.length - 1]);
    if (requested >= 1 && requested <= PESQUISA_FIG_MAX_RESULTS) {
      quantity = requested;
      args.pop();
    } else if (requested >= 0 && requested <= 99) {
      invalidQuantity = true;
      args.pop();
    }
  }

  const query = args.join(' ').replace(/\s+/g, ' ').trim();
  return {
    query,
    quantity,
    invalidQuantity,
    tooLong: [...query].length > PESQUISA_FIG_MAX_QUERY_LENGTH,
  };
}

function isGiphyMediaUrl(value) {
  try {
    const url = new URL(String(value));
    const hostname = url.hostname.toLowerCase();
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === '443') &&
      (hostname === 'giphy.com' || hostname.endsWith('.giphy.com'));
  } catch {
    return false;
  }
}

function getGiphyMediaCandidates(item) {
  const images = item?.images || {};
  const candidates = [
    images.downsized_small?.mp4,
    images.fixed_width?.mp4,
    images.fixed_width_downsampled?.mp4,
    images.downsized_medium?.mp4,
    images.downsized?.mp4,
    images.original?.mp4,
    images.downsized_small?.url,
    images.fixed_width?.url,
    images.downsized?.url,
    images.original?.url,
  ];

  return [...new Set(candidates.filter(isGiphyMediaUrl))];
}

function getGiphyItemId(item) {
  const id = String(item?.id || item?.slug || '').trim();
  if (id) return id;
  return getGiphyMediaCandidates(item)[0] || null;
}

function embaralharResultadosGiphy(items) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const rawRandom = Number(pesquisaFigDeps.random());
    const safeRandom = Number.isFinite(rawRandom)
      ? Math.min(Math.max(rawRandom, 0), 0.999999999)
      : 0.5;
    const target = Math.floor(safeRandom * (index + 1));
    [shuffled[index], shuffled[target]] = [shuffled[target], shuffled[index]];
  }
  return shuffled;
}

function selecionarResultadosAleatorios(items, query) {
  const unique = [];
  const seen = new Set();
  for (const item of items) {
    const id = getGiphyItemId(item);
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    unique.push(item);
  }

  const queryKey = String(query || '').trim().toLowerCase();
  const recent = new Set(figurinhasRecentesPorBusca.get(queryKey) || []);
  const fresh = unique.filter(item => {
    const id = getGiphyItemId(item);
    return !id || !recent.has(id);
  });

  // Só reutiliza resultados recentes quando a pesquisa não oferece alternativas.
  return embaralharResultadosGiphy(fresh.length ? fresh : unique);
}

function registrarFigurinhaRecente(query, item) {
  const id = getGiphyItemId(item);
  if (!id) return;

  const queryKey = String(query || '').trim().toLowerCase();
  const recent = (figurinhasRecentesPorBusca.get(queryKey) || []).filter(value => value !== id);
  recent.push(id);
  figurinhasRecentesPorBusca.set(queryKey, recent.slice(-FIG_CATEGORIA_RECENT_LIMIT));
}

function detectGiphyMediaFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 100) return null;
  if (buffer.toString('ascii', 0, 3) === 'GIF') return 'gif';
  if (buffer.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  return null;
}

async function buscarFigurinha(sock, msg, jid, query, qtd, stickerCount, author, options = {}) {
  const limit = Math.min(Math.max(Number.parseInt(qtd, 10) || 1, 1), 10);
  const randomize = options.randomize === true;
  const apiLimit = randomize ? FIG_CATEGORIA_SEARCH_LIMIT : limit;
  const senderJid = msg?.key?.participant || msg?.key?.remoteJid;
  const quoted = msg ? { quoted: msg } : {};

  const react = async emoji => {
    if (!msg?.key) return;
    try {
      await sock.sendMessage(jid, { react: { text: emoji, key: msg.key } });
    } catch (error) {
      console.warn('[pesquisafig] Não foi possível actualizar a reação:', error.message);
    }
  };

  await react('⏳');

  try {
    const key = String(process.env.GIPHY_KEY || '').trim();
    if (!key) {
      const error = new Error('GIPHY_KEY não configurada');
      error.code = 'MISSING_GIPHY_KEY';
      throw error;
    }

    const params = new URLSearchParams({
      api_key: key,
      q: query,
      limit: String(apiLimit),
      rating: 'pg',
      lang: 'pt',
      bundle: 'messaging_non_clips',
    });
    const data = await pesquisaFigDeps.fetchJson(
      `${GIPHY_SEARCH_ENDPOINT}?${params.toString()}`,
      { timeout: 12_000 }
    );

    const status = Number(data?.meta?.status);
    if (status !== 200) {
      const error = new Error(`GIPHY respondeu com status ${status || 'inválido'}`);
      error.code = Number.isFinite(status) && status > 0 ? `GIPHY_${status}` : 'GIPHY_INVALID_RESPONSE';
      throw error;
    }

    const apiResults = Array.isArray(data.data) ? data.data : [];
    const results = randomize
      ? selecionarResultadosAleatorios(apiResults, query)
      : apiResults.slice(0, limit);
    const safeQuery = query.replace(/[*_~`]/g, '').slice(0, PESQUISA_FIG_MAX_QUERY_LENGTH);
    if (!results.length) {
      await sock.sendMessage(jid, {
        text: `🔎 Não encontrei resultados para “${safeQuery}”. Tente outras palavras.`,
      }, quoted);
      await react('❌');
      return;
    }

    let sent = 0;
    for (const item of results) {
      if (sent >= limit) break;
      let mediaBuffer = null;
      let mediaFormat = null;

      for (const mediaUrl of getGiphyMediaCandidates(item)) {
        try {
          const candidate = await pesquisaFigDeps.fetchBuffer(mediaUrl, {
            timeout: 12_000,
            maxBytes: PESQUISA_FIG_MAX_MEDIA_BYTES,
            allowedHosts: GIPHY_MEDIA_ALLOWED_HOSTS,
          });
          const detectedFormat = detectGiphyMediaFormat(candidate);
          if (!detectedFormat) continue;
          mediaBuffer = candidate;
          mediaFormat = detectedFormat;
          break;
        } catch (error) {
          console.warn('[pesquisafig] Não foi possível descarregar uma versão do GIF:', error.message);
        }
      }

      if (!mediaBuffer) continue;

      let sticker;
      try {
        const duration = Number(item?.duration) || 0;
        sticker = await pesquisaFigDeps.videoToStickerBuffer(
          mediaBuffer,
          mediaFormat,
          duration,
          VIDEO_STICKER_MAX_SECONDS
        );
        if (!Buffer.isBuffer(sticker) || sticker.length < 100) {
          sticker = await pesquisaFigDeps.convertVideoToSticker(mediaBuffer, duration);
        }
      } catch (error) {
        console.warn('[pesquisafig] Falha ao converter resultado:', error.message);
        continue;
      }

      if (!Buffer.isBuffer(sticker) || sticker.length < 100) continue;

      try {
        await sock.sendMessage(jid, createStickerMessage(sticker, msg, author));
        if (senderJid) {
          try { pesquisaFigDeps.registrarSticker(senderJid, jid, stickerCount); }
          catch (error) { console.warn('[pesquisafig] Falha ao registar figurinha:', error.message); }
        }
        sent++;
        if (randomize) registrarFigurinhaRecente(query, item);
        if (sent < limit && sent < results.length && limit > 1) await pesquisaFigDeps.delay(350);
      } catch (error) {
        console.warn('[pesquisafig] Falha ao enviar figurinha:', error.message);
      }
    }

    if (sent === 0) {
      await sock.sendMessage(jid, {
        text: `⚠️ Encontrei resultados para “${safeQuery}”, mas não consegui preparar nenhuma figurinha. Tente outro tema.`,
      }, quoted);
      await react('❌');
      return;
    }

    await react('✅');
  } catch (error) {
    console.error('[pesquisafig] Falha na pesquisa:', error.message);

    let message = '❌ Não consegui concluir a pesquisa agora. Tente novamente mais tarde.';
    if (error.code === 'MISSING_GIPHY_KEY') {
      message = '⚠️ A pesquisa de figurinhas está temporariamente indisponível. A administração precisa configurar a integração GIPHY.';
    } else if (error.code === 'GIPHY_401' || error.code === 'GIPHY_403') {
      message = '⚠️ A integração de pesquisa está com uma chave inválida ou sem autorização. Avise a administração.';
    } else if (error.code === 'GIPHY_429') {
      message = '⏳ A pesquisa atingiu o limite temporário de pedidos. Aguarde um pouco e tente novamente.';
    }

    await sock.sendMessage(jid, { text: message }, quoted);
    await react('❌');
  }
}

// ─── Categorias predefinidas ──────────────────────────────────

async function handleFigCategoria(sock, msg, jid, caption, cmd, query, stickerCount, author) {
  const rawQtd = caption.replace(new RegExp(`^[!.,\\/]*${cmd}\\s*`, 'i'), '').trim();
  const qtd    = rawQtd || '1';
  await buscarFigurinha(sock, msg, jid, query, qtd, stickerCount, author, { randomize: true });
}

// ─── Pesquisa livre ───────────────────────────────────────────

async function handlePesquisaFig(sock, msg, jid, caption, getPrefix, stickerCount, author) {
  const P = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  const { query, quantity, invalidQuantity, tooLong } = parsePesquisaFigInput(caption, P);

  if (!query) {
    await sock.sendMessage(jid, {
      text: '⚠️ Informe o tema da pesquisa.\nEx.: *' + P + 'pesquisafig cachorro fofo*\nPara receber várias: *' + P + 'pesquisafig cachorro fofo 3*.',
    }, { quoted: msg });
    return;
  }

  if (invalidQuantity) {
    await sock.sendMessage(jid, {
      text: '⚠️ A quantidade deve ser um número entre 1 e ' + PESQUISA_FIG_MAX_RESULTS + '.',
    }, { quoted: msg });
    return;
  }

  if (tooLong) {
    await sock.sendMessage(jid, {
      text: '⚠️ O tema deve ter até ' + PESQUISA_FIG_MAX_QUERY_LENGTH + ' caracteres. Encurte a pesquisa e tente novamente.',
    }, { quoted: msg });
    return;
  }

  await buscarFigurinha(sock, msg, jid, query, quantity, stickerCount, author, { randomize: true });
}

// ═══════════════════════════════════════════════════════════════
// ─── !menufig ─────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleMenuFig(sock, msg, jid, getPrefix) {
  const P = getPrefix(jid);

  const menu =
`╔══════════════════════╗
     🎭 MENU FIGURINHAS
╚══════════════════════╝

🖼️ *CRIAR*
  ▸ ${P}s — envie uma imagem ou vídeo com o comando na legenda, ou responda à mídia
  ▸ ${P}f — alias do ${P}s
  ▸ ${P}roubarfig — responde a uma figurinha e coloca seu nome em *Feito por:*
  ▸ ${P}rename <texto> — destaca o texto nos metadados e deixa *Tico Bot* como autor
  ▸ ${P}rename — aplica a configuração salva à figurinha respondida
  ▸ ${P}r <texto>
  ▸ ${P}r
  ▸ ${P}autorename <pacote> / <autor opcional> — configura novas figurinhas
  ▸ ${P}autorename off — desativa a configuração
  ▸ ${P}attp — texto animado
  ▸ ${P}attp2 — texto animado v2
  ▸ ${P}attp3 — texto animado colorido
  ▸ ${P}brat <texto>
  ▸ ${P}figtexto <texto>
  ▸ ${P}qc <texto>
  ▸ ${P}qc2 <texto>
  ▸ ${P}emojimix <emoji+emoji>
  ▸ ${P}emoji <emoji>

🔄 *CONVERTER*
  ▸ ${P}gif — vídeo → GIF (envie com o comando ou responda ao vídeo)
  ▸ ${P}desfig — sticker → imagem/vídeo
  ▸ ${P}toimg — alias do ${P}desfig
  ▸ ${P}togif — sticker animado → vídeo em loop

🔊 *ÁUDIO*
  ▸ ${P}sa
  • Padrão: até 10s; acelera vídeo e áudio juntos quando necessário.
  ▸ ${P}sa15
  • Até 15s, sem acelerar nem cortar; compressão de até 1 MB.
  ▸ ${P}sa20
  • Até 20s, sem acelerar nem cortar; reduz FPS, resolução e qualidade para caber em 1 MB.
  ▸ ${P}sa25
  ▸ ${P}sahd
  ▸ ${P}saudio
  • Combina imagem/vídeo e áudio em qualquer ordem; áudio até 10s, vídeo até 35s e animação acelerada acima de 9s.
  ▸ ${P}splay <som>
  • Adiciona som do YouTube a uma figurinha, imagem, vídeo ou GIF (áudio de 10s).
  ▸ ${P}cortaraudio <segundos> — corta o áudio respondido (ex.: 30s)
  ▸ ${P}estourar — amplificar áudio de uma mídia

🔎 *PACOTES & BUSCA*
  ▸ ${P}figlista reacao — busca no pacote do grupo
  ▸ ${P}figenviar sorriso — envia uma figurinha salva
  ▸ Admins: responda à figurinha com ${P}figsalvar sorriso reacao
  ▸ ${P}fig <tema> — buscar figurinhas por categoria
  ▸ ${P}figemoji
  ▸ ${P}figroblox
  ▸ ${P}figmeme
  ▸ ${P}figcoreana
  ▸ ${P}figraiva
  ▸ ${P}figengracada
  ▸ ${P}figdesenho
  ▸ ${P}pesquisafig <tema> [1-5] — pesquisa GIFs e envia até cinco figurinhas

━━━━━━━━━━━━━━━━━━━━━━━━`;

  await enviarMenuComandos(sock, msg, jid, menu);
  console.log('🎭 Menu figurinhas enviado');
}

// ═══════════════════════════════════════════════════════════════
// ─── EXPORTS ──────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

module.exports = {
  handleSticker,
  processMedia,
  handleDesfig,
  handleToImg,
  handleToGif,
  handleEstourar,
  handleBrat,
  handleFigtexto,
  handleAttp,
  handleQc,
  handleEmojiMix,
  handleEmoji,
  handleFigCategoria,
  handlePesquisaFig,
  parsePesquisaFigInput,
  setPesquisaFigDependencies,
  resetPesquisaFigDependencies,
  handleMenuFig,
  setLogger,
  videoToStickerBuffer,
  isViewOnceMessage,
  getViewOnceStickerWarning,
  muxStickerAudioIntoVideo,
  getVideoAccelerationNotice,
  animatedWebpToMp4Buffer,
};
