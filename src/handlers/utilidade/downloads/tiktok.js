'use strict';

const fs = require('fs');
const path = require('path');

const { log } = require('./log');
const { aceitarLinkDownload } = require('./rede');
const { getFfmpegPath, getYtDlpArgs, getYtDlpPath, ytDlp, ffmpeg } = require('./binarios');
const { createTikTokCookieContext } = require('./cookies');
const { parseYtDlpJson } = require('./metadados');
const { buildTikTokVideoArgs } = require('./plataformas');
const { SIZE_LIMIT, formatarMensagemDownloadCompacta, buildTiktokCaption } = require('./legendas');
const { tmpPath, safeDel } = require('./temporarios');

// ──────────────────────────────────────────────────────────────────────────────

const TIKTOK_PHOTO_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

const MAX_TIKTOK_PHOTOS = 35;

const MAX_TIKTOK_PHOTO_TOTAL_BYTES = 256 * 1024 * 1024;

function formatTikTokPhotoDate(value) {
  if (value === undefined || value === null || value === '') return null;
  const raw = String(value).trim();
  let date;

  if (/^\d{8}$/.test(raw)) {
    date = new Date(Date.UTC(Number(raw.slice(0, 4)), Number(raw.slice(4, 6)) - 1, Number(raw.slice(6, 8))));
  } else if (/^\d{10,13}(?:\.\d+)?$/.test(raw)) {
    const timestamp = Number(raw);
    date = new Date(raw.length >= 13 ? timestamp : timestamp * 1000);
  } else {
    date = new Date(raw);
  }

  if (!Number.isFinite(date.getTime())) return null;
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return day + '/' + month + '/' + date.getUTCFullYear();
}

function formatTikTokPhotoCount(value) {
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? Math.floor(count).toLocaleString('pt-BR') : null;
}

function buildTikTokPhotoCaption(meta, totalBytes, imageCount, link) {
  const data = meta && typeof meta === 'object' ? meta : {};
  const author = data.author && typeof data.author === 'object' ? data.author : {};
  let creatorFromLink = null;
  try {
    creatorFromLink = decodeURIComponent(new URL(link).pathname.match(/\/@([^/]+)\/photo\//i)?.[1] || '');
  } catch {}
  const rawCreator = data.user || author.uniqueId || author.unique_id ||
    (typeof data.author === 'string' ? data.author : null) ||
    data.uploader || data.uploader_id || creatorFromLink || null;
  const creator = typeof rawCreator === 'string' ? rawCreator.replace(/^@+/, '') : null;
  const description = String(data.desc || data.description || data.title || '').trim();
  const title = description ? description.slice(0, 100) : 'Publicação de fotos';
  const stats = data.stats || data.statistics || {};
  const views = formatTikTokPhotoCount(stats.playCount ?? stats.viewCount ?? data.view_count);
  const likes = formatTikTokPhotoCount(stats.diggCount ?? stats.likeCount ?? data.like_count);
  const comments = formatTikTokPhotoCount(stats.commentCount ?? data.comment_count);
  const shares = formatTikTokPhotoCount(stats.shareCount ?? stats.repostCount ?? data.repost_count);
  const uploadDate = formatTikTokPhotoDate(
    data.createTime ?? data.create_time ?? data.timestamp ?? data.date ?? data.upload_date
  );

  const images = Array.isArray(data.imagePost?.images)
    ? data.imagePost.images
    : Array.isArray(data.images) ? data.images : [];
  const dimensions = [...new Set(images.map(image => {
    const width = Number(image?.imageWidth ?? image?.width);
    const height = Number(image?.imageHeight ?? image?.height);
    return width > 0 && height > 0 ? width + 'x' + height : null;
  }).filter(Boolean))];
  const resolution = dimensions.length > 1
    ? 'Variadas (' + dimensions.slice(0, 3).join(', ') + ')'
    : dimensions[0] || null;

  const apiTags = Array.isArray(data.textExtra)
    ? data.textExtra.map(item => item?.hashtagName || item?.hashtag_name).filter(Boolean)
    : [];
  const descriptionTags = [...description.matchAll(/#([\p{L}\p{N}_]+)/gu)].map(match => match[1]);
  const tags = [...new Set([...apiTags, ...descriptionTags]
    .map(tag => String(tag).replace(/^#+/, '').trim())
    .filter(Boolean))]
    .slice(0, 5)
    .map(tag => '#' + tag)
    .join(' ');
  const fileSize = totalBytes > 0 ? (totalBytes / 1024 / 1024).toFixed(1) + ' MB' : null;
  const photoCount = Number.isFinite(Number(imageCount)) ? Number(imageCount) : 0;

  let txt = '📸 *ÁLBUM DO TIKTOK BAIXADO*\n\n📍 *Plataforma:* TikTok\n';
  txt += '📌 *Título:* ' + title + '\n';
  if (creator) txt += '👤 *Criador:* @' + creator + '\n';
  txt += '📸 *Tipo:* Publicação de fotos\n';
  txt += '🖼️ *Imagens:* ' + photoCount + '\n';
  if (uploadDate) txt += '📅 *Postado em:* ' + uploadDate + '\n';
  if (resolution) txt += '🎞️ *Resolução:* ' + resolution + '\n';
  if (fileSize) txt += '💾 *Tamanho:* ' + fileSize + '\n';
  if (views || likes || comments || shares) txt += '\n';
  if (views) txt += '👁️ *Views:* ' + views + '\n';
  if (likes) txt += '❤️ *Curtidas:* ' + likes + '\n';
  if (comments) txt += '💬 *Comentários:* ' + comments + '\n';
  if (shares) txt += '🔁 *Compartilhamentos:* ' + shares + '\n';
  if (tags) txt += '\n🏷️ *Tags:* ' + tags + '\n';
  txt += '\n🔗 ' + (data.webpage_url || link);
  return formatarMensagemDownloadCompacta(txt);
}

function getGalleryDlRuntime() {
  const projectRoot = path.resolve(__dirname, '..', '..', '..', '..');
  const runtimeRoot = path.join(projectRoot, '.yt-dlp-runtime', 'gallery-dl-python');
  if (!fs.existsSync(path.join(runtimeRoot, 'gallery_dl', '__init__.py'))) return null;

  const configPath = path.join(projectRoot, '.yt-dlp-runtime', 'gallery-dl-python.json');
  let config = null;
  try { config = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch {}

  const command = typeof config?.command === 'string' && config.command.trim()
    ? config.command
    : (process.platform === 'win32' ? 'py' : 'python3');
  const prefixArgs = Array.isArray(config?.prefixArgs) && config.prefixArgs.every(arg => typeof arg === 'string')
    ? config.prefixArgs
    : (process.platform === 'win32' && command === 'py' ? ['-3'] : []);

  return { command, prefixArgs, runtimeRoot, projectRoot };
}

function runGalleryDl(args, timeout = 90000) {
  const runtime = getGalleryDlRuntime();
  if (!runtime) {
    return Promise.resolve({
      ok: false,
      stdout: '',
      stderr: 'gallery-dl não instalado. Execute npm run build para instalar o suporte a fotos do TikTok.',
    });
  }

  const { execFile } = require('child_process');
  const pythonPath = [
    runtime.runtimeRoot,
    process.env.PYTHONPATH,
  ].filter(Boolean).join(path.delimiter);

  return new Promise(resolve => {
    execFile(
      runtime.command,
      [...runtime.prefixArgs, '-m', 'gallery_dl', ...args],
      {
        cwd: runtime.projectRoot,
        timeout,
        maxBuffer: 1024 * 1024 * 20,
        env: { ...process.env, PYTHONPATH: pythonPath },
      },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          stdout: typeof stdout === 'string' ? stdout : '',
          stderr: typeof stderr === 'string' ? stderr : (error?.message || ''),
        });
      }
    );
  });
}

function listTiktokPhotoFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && TIKTOK_PHOTO_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
    .map(entry => path.join(directory, entry.name))
    .sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, { numeric: true }));
}

async function downloadTiktokPhotoPost(link, id, cookieFilePath) {
  const outputDir = tmpPath(id, '_tiktok_photos');
  fs.mkdirSync(outputDir, { recursive: true });

  try {
    const args = buildTikTokPhotoArgs({ outputDir, cookieFilePath, link });
    const result = await runGalleryDl(args, 120000);
    if (!result.ok) {
      const diagnostic = (result.stderr || result.stdout || 'sem detalhes').trim().slice(-1200);
      throw new Error('gallery-dl não conseguiu extrair as fotos: ' + diagnostic);
    }

    const files = listTiktokPhotoFiles(outputDir);
    if (files.length === 0) {
      throw new Error('O TikTok não devolveu imagens para esse post. Verifique se o post está público e se os cookies ainda são válidos.');
    }
    if (files.length > MAX_TIKTOK_PHOTOS) {
      throw new Error('O post excede o limite de ' + MAX_TIKTOK_PHOTOS + ' imagens.');
    }

    let totalBytes = 0;
    for (const file of files) {
      const size = fs.statSync(file).size;
      if (size < 1000 || size > SIZE_LIMIT) {
        throw new Error('Uma das imagens está vazia ou excede o limite permitido.');
      }
      totalBytes += size;
    }
    if (totalBytes > MAX_TIKTOK_PHOTO_TOTAL_BYTES) {
      throw new Error('O conjunto de imagens excede o limite de download de 256 MB.');
    }

    let metadata = null;
    const metadataPath = path.join(outputDir, 'info.json');
    try {
      if (fs.existsSync(metadataPath)) {
        const parsed = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) metadata = parsed;
      }
    } catch (error) {
      log.warn('[TikTok] Não foi possível ler os metadados da publicação:', error.message);
    }

    return { outputDir, files, totalBytes, metadata };
  } catch (error) {
    fs.rmSync(outputDir, { recursive: true, force: true });
    throw error;
  }
}

const TIKTOK_AUDIO_EXTENSIONS = new Set(['.mp3', '.m4a', '.aac', '.ogg', '.opus', '.wav', '.flac', '.webm']);

function isTikTokPhotoUrl(input) {
  try {
    const url = new URL(input);
    return url.protocol === 'https:' &&
      (url.hostname === 'tiktok.com' || url.hostname.endsWith('.tiktok.com')) &&
      url.pathname.split('/').some((part, index, parts) => part.toLowerCase() === 'photo' && /^[0-9]+$/.test(parts[index + 1] || ''));
  } catch {
    return false;
  }
}

function buildTikTokPhotoArgs({ outputDir, cookieFilePath, link }) {
  if (typeof outputDir !== 'string' || !outputDir.trim()) {
    throw new Error('Pasta de saída das fotos TikTok inválida.');
  }
  if (!isTikTokPhotoUrl(link)) {
    throw new Error('Link de publicação de fotos do TikTok inválido.');
  }

  const args = [
    '--config-ignore',
    '-D', outputDir,
    '-f', '{id}_{num}.{extension}',
    '-o', 'extractor.tiktok.photos=true',
    '-o', 'extractor.tiktok.videos=false',
    '-o', 'extractor.tiktok.audio=false',
    '--write-info-json',
  ];
  if (typeof cookieFilePath === 'string' && cookieFilePath.trim()) {
    args.push('--cookies', cookieFilePath);
  }
  args.push(link);
  return args;
}

function buildTikTokPhotoAudioArgs({ outputDir, cookieFilePath, link }) {
  if (typeof outputDir !== 'string' || !outputDir.trim()) {
    throw new Error('Pasta de saída do áudio TikTok inválida.');
  }
  if (!isTikTokPhotoUrl(link)) {
    throw new Error('Link de publicação de fotos do TikTok inválido.');
  }

  const args = [
    '--config-ignore',
    '-D', outputDir,
    '-f', '{id}_audio.{extension}',
    '-o', 'extractor.tiktok.photos=false',
    '-o', 'extractor.tiktok.videos=false',
    '-o', 'extractor.tiktok.audio=true',
  ];
  if (typeof cookieFilePath === 'string' && cookieFilePath.trim()) {
    args.push('--cookies', cookieFilePath);
  }
  args.push(link);
  return args;
}

function listTikTokAudioFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && TIKTOK_AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
    .map(entry => path.join(directory, entry.name))
    .sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, { numeric: true }));
}

async function downloadTikTokPhotoAudio(link, id, cookieFilePath) {
  const outputDir = tmpPath(id, '_tiktok_photo_audio');
  fs.mkdirSync(outputDir, { recursive: true });

  try {
    const args = buildTikTokPhotoAudioArgs({ outputDir, cookieFilePath, link });
    const result = await runGalleryDl(args, 120000);
    if (!result.ok) {
      const diagnostic = (result.stderr || result.stdout || 'sem detalhes').trim().slice(-1200);
      throw new Error('gallery-dl não conseguiu extrair o áudio: ' + diagnostic);
    }

    const files = listTikTokAudioFiles(outputDir);
    if (files.length === 0) {
      throw new Error('A publicação não disponibilizou uma faixa de áudio para download.');
    }
    if (files.length > 1) {
      throw new Error('A publicação devolveu mais de uma faixa de áudio; download cancelado por segurança.');
    }

    const filePath = files[0];
    const size = fs.statSync(filePath).size;
    if (size < 1000 || size > SIZE_LIMIT) {
      throw new Error('A faixa de áudio está vazia ou excede o limite permitido.');
    }
    return { outputDir, file: filePath };
  } catch (error) {
    fs.rmSync(outputDir, { recursive: true, force: true });
    throw error;
  }
}

// !tiktok
async function handleTiktok(sock, msg, jid, caption, getPrefix) {
  const P = getPrefix(jid);
  let link = caption.replace(/^[!.,\/]*tiktok2?\s*/i, '').trim();
  if (!link || !link.startsWith('http')) {
    return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta(`⚠️ *LINK DO TIKTOK AUSENTE*\nEnvie o link da publicação. Ex.: *` + P + `tiktok https://vm.tiktok.com/xxx*`) }, { quoted: msg });
  }

  link = await aceitarLinkDownload(sock, msg, jid, link, { formatoCompacto: true });
  if (!link) return;

  const ytdlp = await getYtDlpPath();
  const ffmpegBin = getFfmpegPath();
  const { randomUUID } = require('crypto');
  const id = randomUUID();

  const cookieContext = createTikTokCookieContext(id);
  const cookieFilePath = cookieContext.cookieFilePath;
  const cleanupCookie = () => cookieContext.cleanup();
  const isPhotoUrl = (() => {
    try { return /\/photo\/\d+(?:\/|$)/i.test(new URL(link).pathname); }
    catch { return false; }
  })();

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });
  log.info(`🎵 tiktok: baixando ${link}`);

  const rawPath = tmpPath(id, '_raw.mp4');
  const outPath = tmpPath(id, '_out.mp4');

  const dlArgs = buildTikTokVideoArgs({
    baseArgs: getYtDlpArgs(),
    cookieFilePath,
    outputPath: rawPath,
    link,
  });
  if (cookieFilePath) log.info('🍪 Usando cookies');

  const downloadResult = isPhotoUrl
    ? { ok: false, stdout: '', stderr: 'TikTok photo post' }
    : await ytDlp(ytdlp, dlArgs, 120000, { groupId: jid });
  const { ok: dlOk, stderr: dlStderr, stdout: dlStdout } = downloadResult;
  if (!dlOk) {
    const isPhoto = /\/photo\/\d+(?:[/?#]|$)|photo.?post|image.?post|no video formats found|no formats found/i.test(link + '\n' + (dlStderr || ''));
    if (isPhoto) {
      safeDel(rawPath, outPath);
      try {
        const photoPost = await downloadTiktokPhotoPost(link, id, cookieFilePath);
        try {
          const total = photoPost.files.length;
          const photoCaption = buildTikTokPhotoCaption(
            photoPost.metadata,
            photoPost.totalBytes,
            total,
            link
          );
          for (let index = 0; index < total; index++) {
            const file = photoPost.files[index];
            const buffer = fs.readFileSync(file);
            const ext = path.extname(file).toLowerCase();
            const mimetype = ext === '.png' ? 'image/png'
              : ext === '.webp' ? 'image/webp' : 'image/jpeg';
            const content = { image: buffer, mimetype };
            if (index === 0) content.caption = photoCaption;
            await sock.sendMessage(jid, content, index === 0 ? { quoted: msg } : undefined);
          }
        } finally {
          fs.rmSync(photoPost.outputDir, { recursive: true, force: true });
        }
        await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
        cleanupCookie();
        return;
      } catch (error) {
        cleanupCookie();
        log.warn('TikTok: falha ao baixar publicação de fotos:', error.message);
        return sock.sendMessage(jid, {
          text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI BAIXAR O ÁLBUM*\nConfira se a publicação do TikTok continua disponível e se sua sessão ainda está válida.'),
        }, { quoted: msg });
      }
    }
    cleanupCookie();
    return sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('❌ *VÍDEO DO TIKTOK INDISPONÍVEL*\nConfira se o link está correto e se a publicação ainda está ativa.')
    }, { quoted: msg });
  }

  if (!fs.existsSync(rawPath)) {
    cleanupCookie();
    return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta('❌ *ARQUIVO DO TIKTOK NÃO LOCALIZADO*\nNão consegui recuperar o vídeo desta publicação.') }, { quoted: msg });
  }

  const encOk = await ffmpeg(ffmpegBin, [
    '-y', '-i', rawPath,
    '-c:v', 'libx264', '-profile:v', 'baseline', '-level', '3.1',
    '-preset', 'fast', '-crf', '28',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k',
    '-movflags', '+faststart', outPath
  ]);

  safeDel(rawPath);

  if (!encOk || !fs.existsSync(outPath)) {
    cleanupCookie();
    return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI PREPARAR O VÍDEO*\nO download terminou, mas a conversão para MP4 falhou. Tente novamente.') }, { quoted: msg });
  }

  const videoBuffer = fs.readFileSync(outPath);
  safeDel(outPath);

  if (videoBuffer.length > SIZE_LIMIT) {
    cleanupCookie();
    return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta('⚠️ *VÍDEO ACIMA DO LIMITE*\nO arquivo ultrapassa os 64 MB aceitos pelo WhatsApp.') }, { quoted: msg });
  }

  // O próprio download já devolve os metadados; evita uma segunda chamada ao TikTok.
  const meta = parseYtDlpJson(dlStdout);

  const finalCaption = buildTiktokCaption(meta, videoBuffer.length, link);

  await sock.sendMessage(jid, { video: videoBuffer, mimetype: 'video/mp4', caption: finalCaption }, { quoted: msg });
  await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
  cleanupCookie();
}

module.exports = {
  formatTikTokPhotoDate,
  buildTikTokPhotoCaption,
  listTiktokPhotoFiles,
  isTikTokPhotoUrl,
  buildTikTokPhotoArgs,
  buildTikTokPhotoAudioArgs,
  listTikTokAudioFiles,
  downloadTikTokPhotoAudio,
  handleTiktok,
};
