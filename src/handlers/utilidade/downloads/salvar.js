'use strict';

const fs = require('fs');
const path = require('path');
const { createTicoStickerMessage } = require('../../../services/tico-media/sticker-metadata');
const { convertVideoToSticker } = require(path.join(__dirname, '..', '..', '..', 'services', 'tico-media', 'stickers'));

const { log } = require('./log');
const { aceitarLinkDownload } = require('./rede');
const { getFfmpegPath, getYtDlpArgs, getYtDlpPath, ytDlp, ffmpeg } = require('./binarios');
const { isXUrl, buildXVideoArgs } = require('./plataformas');
const { createInstagramCookieContext, createXCookieContext } = require('./cookies');
const { fetchMeta } = require('./metadados');
const { downloadPinterestImage } = require('./pinterest');
const { formatMeta, SIZE_LIMIT, formatarMensagemDownloadCompacta } = require('./legendas');
const { tmpPath, safeDel } = require('./temporarios');

// ─── Handlers ─────────────────────────────────────────────────────────────────

// !save
async function handleSave(sock, msg, jid, caption) {
  const comandoSave = String(caption || '').trim().split(/\s+/)[0] || '/save';
  let link = caption.replace(/^[!.,\/]*save\s*/i, '').trim();
  if (!link || !link.startsWith('http')) {
    const aviso = '⚠️ *LINK NÃO INFORMADO*\nEnvie o endereço completo da publicação. Exemplo: *' + comandoSave + ' https://...*';
    return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta(aviso) }, { quoted: msg });
  }

  link = await aceitarLinkDownload(sock, msg, jid, link, { formatoCompacto: true });
  if (!link) return;

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  const ytdlp = await getYtDlpPath();
  const ffmpegBin = getFfmpegPath();
  const { randomUUID } = require('crypto');
  const id = randomUUID();
  const outTemplate = tmpPath(id, '_raw.%(ext)s');

  // Metadados em background
  const metaPromise = fetchMeta(ytdlp, link, [], { groupId: jid });

  const baseArgs = [...getYtDlpArgs(), '--no-playlist', '--max-filesize', '200m'];
  const parsedLink = new URL(link);
  const isInstagram = parsedLink.hostname === 'instagram.com' || parsedLink.hostname.endsWith('.instagram.com');
  const isX = isXUrl(link);
  const isPinterest = /pinterest|pin\.it/i.test(link);
  let instagramCookieContext = null;
  let xCookieContext = null;
  let downloadArgs = baseArgs;

  if (isX) {
    xCookieContext = createXCookieContext(id);
    downloadArgs = buildXVideoArgs({
      baseArgs,
      cookieFilePath: xCookieContext.cookieFilePath,
      outputPath: outTemplate,
      link,
    });
  } else {
    if (isInstagram) {
      instagramCookieContext = createInstagramCookieContext(id);
      if (instagramCookieContext.cookieFilePath) baseArgs.push('--cookies', instagramCookieContext.cookieFilePath);
      baseArgs.push('--referer', 'https://www.instagram.com/');
    }
    if (isPinterest) {
      baseArgs.push(
        '--referer', 'https://www.pinterest.com',
        '--user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        // Não aceitar miniaturas como se fossem o conteúdo principal: prioriza
        // streams de vídeo e deixa Pins estáticos para o fallback de imagem.
        '-f', 'bestvideo*+bestaudio/bestvideo*/best[protocol^=http][vcodec!=none]'
      );
    }
    baseArgs.push('-o', outTemplate, link);
  }

  let downloadResult;
  try {
    downloadResult = await ytDlp(ytdlp, downloadArgs, 120000, { groupId: jid });
  } finally {
    instagramCookieContext?.cleanup();
    xCookieContext?.cleanup();
  }
  const { ok: dlOk, stderr: dlStderr } = downloadResult;
  const base = outTemplate.replace('.%(ext)s', '');
  const exts = ['.mp4','.mkv','.webm','.mov','.mp3','.m4a','.jpg','.jpeg','.png','.gif','.webp','.opus','.ogg','.pdf','.zip','.txt'];
  let filePath = exts.map(e => base + e).find(p => fs.existsSync(p)) || null;

  // Se o extractor ainda tiver produzido uma miniatura estática, não a envia
  // imediatamente: tenta primeiro recuperar a imagem original do Pin.
  if (isPinterest && (!filePath || /\.(?:jpe?g|png|webp)$/i.test(filePath))) {
    const imageFallback = await downloadPinterestImage(link, base);
    if (imageFallback) filePath = imageFallback;
  }
  if (!dlOk && !filePath) {
    const failureText = isPinterest
      ? '❌ *NÃO CONSEGUI BAIXAR O PIN*\nConfira se a publicação está pública e se o link continua válido.'
      : isX
        ? (/login|cookie|authentication|sign in|auth|age.?restrict|sensitive|401|403|guest token/i.test(dlStderr || '')
          ? '❌ *O X BLOQUEOU O ACESSO*\nEsta publicação pode exigir login. Para conteúdo da sua própria sessão, configure X_COOKIES (ou TWITTER_COOKIES) com cookies Netscape exportados.'
          : '❌ *NÃO CONSEGUI BAIXAR DO X*\nConfira se a publicação está disponível e contém um vídeo. Conteúdos protegidos podem exigir X_COOKIES.')
        : isInstagram
          ? (/login|cookie|authentication|sign in|checkpoint/i.test(dlStderr || '')
            ? '❌ *O INSTAGRAM EXIGE LOGIN*\nAtualize INSTAGRAM_COOKIES ou o arquivo instagram_cookies.txt com uma sessão válida e tente novamente.'
            : '❌ *NÃO CONSEGUI BAIXAR DO INSTAGRAM*\nConfira se o perfil ou a publicação está público e se a sessão configurada continua válida.')
          : '❌ *DOWNLOAD NÃO CONCLUÍDO*\nConfira o link e veja se a publicação continua disponível.';
    return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta(failureText) }, { quoted: msg });
  }

  if (!filePath) {
    const aviso = '❌ *ARQUIVO NÃO LOCALIZADO*\nA plataforma não entregou o arquivo esperado. Tente novamente com outro link.';
    return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta(aviso) }, { quoted: msg });
  }

  let buffer = fs.readFileSync(filePath);
  if (buffer.length < 1000) {
    safeDel(filePath);
    const aviso = '❌ *ARQUIVO VAZIO*\nO conteúdo veio sem dados. Confira a publicação e tente novamente.';
    return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta(aviso) }, { quoted: msg });
  }
  safeDel(filePath);

  let lower = filePath.toLowerCase();
  let name = path.basename(filePath);

  // Converte vídeo para MP4 compatível
  const videoExt = lower.match(/\.(mp4|mov|webm|mkv)$/);
  if (videoExt) {
    const inPath = tmpPath(id, `_in${videoExt[0]}`);
    const outPath = tmpPath(id, '_out.mp4');
    fs.writeFileSync(inPath, buffer);
    const ok = await ffmpeg(ffmpegBin, [
      '-y', '-i', inPath,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-r', '30',
      '-profile:v', 'baseline', '-level', '3.0',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', outPath
    ]);
    safeDel(inPath);
    if (ok && fs.existsSync(outPath)) {
      const conv = fs.readFileSync(outPath);
      if (conv.length > 1000) { buffer = conv; lower = outPath.toLowerCase(); name = name.replace(videoExt[0], '.mp4'); }
      safeDel(outPath);
    }
  }

  const meta = await metaPromise;

  // Caption detalhada para vídeos
  const buildVideoCaption = (meta, fileSizeBytes, sourceLink) => {
    const titulo     = meta?.title || meta?.description?.slice(0, 100) || null;
    const autor      = meta?.uploader || meta?.channel || meta?.creator || null;
    const durSec     = meta?.duration || 0;
    const durStr     = durSec ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : null;
    const views      = meta?.view_count    ? Number(meta.view_count).toLocaleString('pt-BR')    : null;
    const likes      = meta?.like_count    ? Number(meta.like_count).toLocaleString('pt-BR')    : null;
    const comments   = meta?.comment_count ? Number(meta.comment_count).toLocaleString('pt-BR') : null;
    const shares     = meta?.repost_count  ? Number(meta.repost_count).toLocaleString('pt-BR')  : null;
    const width      = meta?.width && meta?.height ? `${meta.width}x${meta.height}` : null;
    const fps        = meta?.fps           ? `${meta.fps} fps`                                  : null;
    const fileSize   = fileSizeBytes       ? `${(fileSizeBytes / 1024 / 1024).toFixed(1)} MB`  : null;
    const tags       = meta?.tags?.length  ? meta.tags.slice(0, 5).map(t => `#${t}`).join(' ') : null;
    const uploadDate = meta?.upload_date
      ? `${meta.upload_date.slice(6,8)}/${meta.upload_date.slice(4,6)}/${meta.upload_date.slice(0,4)}`
      : null;

    const platform =
      /tiktok/i.test(sourceLink)           ? '🎵 TikTok'    :
      /instagram/i.test(sourceLink)        ? '📸 Instagram'  :
      /youtube\.com|youtu\.be/i.test(sourceLink) ? '▶️ YouTube'  :
      /twitter\.com|x\.com/i.test(sourceLink)    ? '🐦 Twitter/X' :
      /pinterest|pin\.it/i.test(sourceLink)      ? '📌 Pinterest' :
      /facebook|fb\.com/i.test(sourceLink)       ? '📘 Facebook'  :
      '🌐 Web';

    let txt = `📥 *DOWNLOAD CONCLUÍDO*\n\n📍 *Plataforma:* ${platform}\n`;
    if (titulo)     txt += `📌 *Título:* ${titulo}\n`;
    if (autor)      txt += `👤 *Canal/Autor:* ${autor}\n`;
    if (durStr)     txt += `⏱️ *Duração:* ${durStr}\n`;
    if (uploadDate) txt += `📅 *Postado em:* ${uploadDate}\n`;
    if (width)      txt += `🎞️ *Resolução:* ${width}\n`;
    if (fps)        txt += `⚡ *FPS:* ${fps}\n`;
    if (fileSize)   txt += `💾 *Tamanho:* ${fileSize}\n`;
    if (views || likes || comments || shares) txt += `\n`;
    if (views)    txt += `👁️ *Views:* ${views}\n`;
    if (likes)    txt += `❤️ *Curtidas:* ${likes}\n`;
    if (comments) txt += `💬 *Comentários:* ${comments}\n`;
    if (shares)   txt += `🔁 *Compartilhamentos:* ${shares}\n`;
    if (tags)     txt += `\n🏷️ *Tags:* ${tags}\n`;
    txt += `\n🔗 ${sourceLink}`;
    return txt;
  };

  const infoText = formatMeta(meta, link);
  const isVideo = lower.match(/\.(mp4|mov|webm|mkv)$/);
  // Antes, quando isVideo era verdadeiro, o texto extra passado pra cap()
  // era sempre descartado — o usuário nunca via avisos como "enviado como
  // documento por ser grande demais". Agora esse aviso vem primeiro, e a
  // legenda de metadados continua logo abaixo.
  const cap = (txt) => {
    let conteudo;
    if (isVideo) {
      const metadados = buildVideoCaption(meta, buffer.length, link)
        .replace(/^📥 \*DOWNLOAD CONCLUÍDO\*\n/u, '');
      conteudo = `📥 *DOWNLOAD CONCLUÍDO*\n${txt ? txt + '\n' : ''}${metadados}`;
    } else {
      conteudo = infoText || '📥 *DOWNLOAD CONCLUÍDO*';
      if (txt) conteudo += '\n' + txt;
    }
    return formatarMensagemDownloadCompacta(conteudo);
  };

  if (buffer.length > SIZE_LIMIT) {
    await sock.sendMessage(jid, { document: buffer, mimetype: 'application/octet-stream', fileName: name, caption: cap('📄 Arquivo acima do limite de envio direto; enviado como documento.') }, { quoted: msg });
  } else if (lower.match(/\.(jpg|jpeg|png|webp|gif)$/)) {
    await sock.sendMessage(jid, { image: buffer, caption: cap('🖼️ Imagem recebida pelo Tico.') }, { quoted: msg });
  } else if (lower.match(/\.(mp4|mov)$/)) {
    try {
      await sock.sendMessage(jid, { video: buffer, mimetype: 'video/mp4', caption: cap('🎬 Vídeo recebido pelo Tico.') }, { quoted: msg });
    } catch {
      await sock.sendMessage(jid, { document: buffer, mimetype: 'application/octet-stream', fileName: name, caption: cap('📄 Vídeo enviado como documento.') }, { quoted: msg });
    }
  } else if (lower.match(/\.(webm|mkv)$/)) {
    await sock.sendMessage(jid, { document: buffer, mimetype: 'application/octet-stream', fileName: name, caption: cap('📄 Vídeo enviado como documento.') }, { quoted: msg });
  } else if (lower.match(/\.(mp3|m4a|opus|ogg)$/)) {
    const legendaAudio = infoText || '📥 *DOWNLOAD CONCLUÍDO*\n🎧 Áudio recebido pelo Tico.';
    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta(legendaAudio),
    }, { quoted: msg });
    await sock.sendMessage(jid, { audio: buffer, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
  } else {
    await sock.sendMessage(jid, { document: buffer, mimetype: 'application/octet-stream', fileName: name, caption: cap('📄 Arquivo recebido pelo Tico.') }, { quoted: msg });
  }

  await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
}

// ──────────────────────────────────────────────────────────────────────────────

// !saverec
async function handleSaveRec(sock, msg, jid, caption, author) {
  const comandoSaveRec = String(caption || '').trim().split(/\s+/)[0] || '/saverec';
  let link = caption.replace(/^[!.,\/]*saverec\s*/i, '').trim();
  if (!link || !link.startsWith('http')) {
    return sock.sendMessage(jid, { text: '⚠️ *LINK AUSENTE*\nEnvie o link do vídeo que deseja recortar. Exemplo: *' + comandoSaveRec + ' https://...*' }, { quoted: msg });
  }
  link = await aceitarLinkDownload(sock, msg, jid, link);
  if (!link) return;

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  const ytdlp = await getYtDlpPath();
  const ffmpegBin = getFfmpegPath();
  const { randomUUID } = require('crypto');
  const id = randomUUID();
  const outTemplate = tmpPath(id, '_raw.%(ext)s');

  // Metadados em background
  const metaPromise = fetchMeta(ytdlp, link, [], { groupId: jid });

  const dlArgs = [...getYtDlpArgs(), '--no-playlist', '--max-filesize', '200m', '-o', outTemplate, link];
  if (/pinterest|pin\.it/i.test(link)) {
    dlArgs.push('--referer', 'https://www.pinterest.com', '--user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36');
  }

  const { ok: dlOk } = await ytDlp(ytdlp, dlArgs, 120000, { groupId: jid });
  if (!dlOk) return sock.sendMessage(jid, { text: '❌ *VÍDEO NÃO DISPONÍVEL*\nNão consegui acessar essa publicação. Confira o link e tente novamente.' }, { quoted: msg });

  const base = outTemplate.replace('.%(ext)s', '');
  let filePath = ['.mp4','.mkv','.webm','.mov'].map(e => base + e).find(p => fs.existsSync(p)) || null;
  if (!filePath) return sock.sendMessage(jid, { text: '❌ *VÍDEO NÃO LOCALIZADO*\nA plataforma não entregou o arquivo esperado.' }, { quoted: msg });

  const recPath = tmpPath(id, '_rec.mp4');
  const ok = await ffmpeg(ffmpegBin, [
    '-y', '-i', filePath,
    '-t', '10', '-vf', 'scale=512:-2:flags=lanczos',
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '28',
    '-c:a', 'aac', '-b:a', '128k', recPath
  ]);
  safeDel(filePath);

  const usePath = (ok && fs.existsSync(recPath)) ? recPath : null;
  if (!usePath) return sock.sendMessage(jid, { text: '❌ *NÃO CONSEGUI PREPARAR O RECORTE*\nO vídeo foi encontrado, mas não consegui converter os primeiros 10 segundos.' }, { quoted: msg });

  const buffer = fs.readFileSync(usePath);
  safeDel(usePath);

  const meta = await metaPromise;

  const buildRecCaption = (meta, fileSizeBytes, sourceLink) => {
    const titulo     = meta?.title || meta?.description?.slice(0, 100) || null;
    const autor      = meta?.uploader || meta?.channel || meta?.creator || null;
    const durSec     = meta?.duration || 0;
    const durStr     = durSec ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : null;
    const views      = meta?.view_count    ? Number(meta.view_count).toLocaleString('pt-BR')    : null;
    const likes      = meta?.like_count    ? Number(meta.like_count).toLocaleString('pt-BR')    : null;
    const comments   = meta?.comment_count ? Number(meta.comment_count).toLocaleString('pt-BR') : null;
    const shares     = meta?.repost_count  ? Number(meta.repost_count).toLocaleString('pt-BR')  : null;
    const width      = meta?.width && meta?.height ? `${meta.width}x${meta.height}` : null;
    const fps        = meta?.fps           ? `${meta.fps} fps`                                  : null;
    const fileSize   = fileSizeBytes       ? `${(fileSizeBytes / 1024 / 1024).toFixed(1)} MB`  : null;
    const tags       = meta?.tags?.length  ? meta.tags.slice(0, 5).map(t => `#${t}`).join(' ') : null;
    const uploadDate = meta?.upload_date
      ? `${meta.upload_date.slice(6,8)}/${meta.upload_date.slice(4,6)}/${meta.upload_date.slice(0,4)}`
      : null;

    const platform =
      /tiktok/i.test(sourceLink)                ? '🎵 TikTok'    :
      /instagram/i.test(sourceLink)             ? '📸 Instagram'  :
      /youtube\.com|youtu\.be/i.test(sourceLink)? '▶️ YouTube'   :
      /twitter\.com|x\.com/i.test(sourceLink)   ? '🐦 Twitter/X' :
      /pinterest|pin\.it/i.test(sourceLink)     ? '📌 Pinterest'  :
      /facebook|fb\.com/i.test(sourceLink)      ? '📘 Facebook'   :
      '🌐 Web';

    let txt = `✂️ *RECORTE PRONTO*\n\n📍 *Plataforma:* ${platform}\n\n`;
    txt += `✂️ *Trecho enviado:* primeiros 10 segundos\n\n`;
    if (titulo)     txt += `📌 *Título:* ${titulo}\n`;
    if (autor)      txt += `👤 *Canal/Autor:* ${autor}\n`;
    if (durStr)     txt += `⏱️ *Duração original:* ${durStr}\n`;
    if (uploadDate) txt += `📅 *Postado em:* ${uploadDate}\n`;
    if (width)      txt += `🎞️ *Resolução:* ${width}\n`;
    if (fps)        txt += `⚡ *FPS:* ${fps}\n`;
    if (fileSize)   txt += `💾 *Tamanho:* ${fileSize}\n`;
    if (views || likes || comments || shares) txt += `\n`;
    if (views)    txt += `👁️ *Views:* ${views}\n`;
    if (likes)    txt += `❤️ *Curtidas:* ${likes}\n`;
    if (comments) txt += `💬 *Comentários:* ${comments}\n`;
    if (shares)   txt += `🔁 *Compartilhamentos:* ${shares}\n`;
    if (tags)     txt += `\n🏷️ *Tags:* ${tags}\n`;
    txt += `\n🔗 ${sourceLink}`;
    return txt;
  };

  const finalCaption = buildRecCaption(meta, buffer.length, link);
  const name = path.basename(usePath);

  if (buffer.length > SIZE_LIMIT) {
    await sock.sendMessage(jid, { document: buffer, mimetype: 'application/octet-stream', fileName: name, caption: finalCaption }, { quoted: msg });
  } else {
    await sock.sendMessage(jid, { video: buffer, mimetype: 'video/mp4', caption: finalCaption }, { quoted: msg });
  }

  try {
    const stickerBuffer = await convertVideoToSticker(buffer);
    await sock.sendMessage(jid, createTicoStickerMessage(stickerBuffer, {
      creatorName: author || msg?.pushName || 'Usuário',
    }), { quoted: msg });
  } catch (e) { log.warn('sticker err:', e.message); }

  await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
}

module.exports = { handleSave, handleSaveRec };
