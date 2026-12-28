'use strict';

const fs = require('fs');
const path = require('path');
const axios = require('axios');

const { log } = require('./log');
const { validateExternalUrl, aceitarLinkDownload } = require('./rede');
const { getFfmpegPath, getYtDlpArgs, getYtDlpPath, ytDlp, ffmpeg } = require('./binarios');
const { fetchMeta } = require('./metadados');
const { SIZE_LIMIT, buildPinterestCaption } = require('./legendas');
const { tmpPath, safeDel } = require('./temporarios');

// Alguns pins do Pinterest são imagens estáticas, não vídeos. O yt-dlp pode
// retornar "No video formats found" nesses casos; tenta recuperar a imagem
// de Open Graph em vez de falhar o comando !save.
async function downloadPinterestImage(link, outputBase) {
  try {
    const validatedPage = await validateExternalUrl(link);
    const page = await axios.get(validatedPage.url.href, {
      timeout: 15000,
      maxRedirects: 0,
      responseType: 'text',
      maxContentLength: 5 * 1024 * 1024,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
      },
      lookup: validatedPage.lookup,
      validateStatus: status => status >= 200 && status < 300,
    });
    const html = typeof page.data === 'string' ? page.data : '';
    const decode = value => value
      .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>');
    const imageMatch = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/i);
    if (!imageMatch?.[1]) return null;

    const imageUrl = new URL(decode(imageMatch[1]), validatedPage.url).href;
    const validatedImage = await validateExternalUrl(imageUrl);
    const image = await axios.get(validatedImage.url.href, {
      timeout: 20000,
      maxRedirects: 0,
      responseType: 'arraybuffer',
      maxContentLength: SIZE_LIMIT,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      lookup: validatedImage.lookup,
      validateStatus: status => status >= 200 && status < 300,
    });
    const contentType = String(image.headers['content-type'] || '').toLowerCase();
    if (!contentType.startsWith('image/')) return null;
    const buffer = Buffer.from(image.data);
    if (buffer.length < 1000 || buffer.length > SIZE_LIMIT) return null;
    const ext = contentType.includes('png') ? '.png'
      : contentType.includes('webp') ? '.webp'
      : contentType.includes('gif') ? '.gif' : '.jpg';
    const outputPath = outputBase + ext;
    fs.writeFileSync(outputPath, buffer);
    log.info('📌 Pinterest: imagem estática recuperada via Open Graph.');
    return outputPath;
  } catch (error) {
    log.warn('Pinterest: fallback de imagem falhou:', error.message);
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────────────────

// !pinterest
async function handlePinterest(sock, msg, jid, caption, dependencies = {}) {
  const commandText = String(caption || '').trim();
  const comandoPinterest = commandText.split(/\s+/)[0] || '/pinterest';
  const isPinterest2 = /pinterest2$/i.test(comandoPinterest);
  const argument = commandText.replace(/^[!.,\/]*pinterest2?\s*/i, '').trim();

  if (!argument) {
    const usage = isPinterest2
      ? '⚠️ *LINK DO PIN AUSENTE*\nEnvie o endereço completo do Pin. Exemplo: *' + comandoPinterest + ' https://pin.it/...*'
      : '📌 *PESQUISA DO PINTEREST*\nDigite um termo para pesquisar imagens ou envie o link de um Pin para baixá-lo. Exemplo: *' + comandoPinterest + ' Vinicius Junior*';
    return sock.sendMessage(jid, { text: usage }, { quoted: msg });
  }

  if (!/^https?:\/\//i.test(argument)) {
    if (isPinterest2) {
      return sock.sendMessage(jid, {
        text: '⚠️ *LINK DO PIN AUSENTE*\nO comando *pinterest2* continua reservado para baixar um Pin por link. Use *!pinterest <pesquisa>* para procurar imagens.',
      }, { quoted: msg });
    }
    const searchHandler = dependencies.searchHandler
      || require('../pinterest-search').handlePinterestImageSearch;
    return searchHandler(sock, msg, jid, argument, dependencies.searchDependencies || {});
  }

  let link = argument;
  link = await aceitarLinkDownload(sock, msg, jid, link);
  if (!link) return;

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  const ytdlp = await getYtDlpPath();
  const ffmpegBin = getFfmpegPath();
  const { randomUUID } = require('crypto');
  const id = randomUUID();
  const outTemplate = tmpPath(id, '_raw.%(ext)s');

  const metaPromise = fetchMeta(ytdlp, link, [], { groupId: jid });

  const dlArgs = [
    ...getYtDlpArgs(), '--no-playlist', '--max-filesize', '200m',
    '--referer', 'https://www.pinterest.com',
    '--user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    '-o', outTemplate, link,
  ];

  const { ok: dlOk } = await ytDlp(ytdlp, dlArgs, 120000, { groupId: jid });
  if (!dlOk) {
    return sock.sendMessage(jid, { text: '❌ *PIN NÃO DISPONÍVEL*\nNão consegui acessar essa publicação. Confira se o Pin está público e tente novamente.' }, { quoted: msg });
  }

  const base = outTemplate.replace('.%(ext)s', '');
  const exts = ['.mp4', '.mkv', '.webm', '.mov', '.jpg', '.jpeg', '.png', '.gif', '.webp'];
  const filePath = exts.map(e => base + e).find(p => fs.existsSync(p)) || null;

  if (!filePath) {
    return sock.sendMessage(jid, { text: '❌ *MÍDIA DO PIN NÃO LOCALIZADA*\nO Pinterest não entregou um arquivo que eu consiga enviar.' }, { quoted: msg });
  }

  let buffer = fs.readFileSync(filePath);
  if (buffer.length < 1000) {
    safeDel(filePath);
    return sock.sendMessage(jid, { text: '❌ *PIN SEM CONTEÚDO*\nO arquivo recebido veio vazio. Tente outro Pin.' }, { quoted: msg });
  }
  safeDel(filePath);

  let lower = filePath.toLowerCase();
  const isVideo = lower.match(/\.(mp4|mov|webm|mkv)$/);

  if (isVideo) {
    const inPath  = tmpPath(id, `_in${isVideo[0]}`);
    const outPath = tmpPath(id, '_out.mp4');
    fs.writeFileSync(inPath, buffer);
    const ok = await ffmpeg(ffmpegBin, [
      '-y', '-i', inPath,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-r', '30',
      '-profile:v', 'baseline', '-level', '3.0',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', outPath,
    ]);
    safeDel(inPath);
    if (ok && fs.existsSync(outPath)) {
      const conv = fs.readFileSync(outPath);
      if (conv.length > 1000) { buffer = conv; lower = outPath.toLowerCase(); }
      safeDel(outPath);
    }
  }

  const meta = await metaPromise;
  const finalCaption = buildPinterestCaption(meta, buffer.length, link);

  if (buffer.length > SIZE_LIMIT) {
    await sock.sendMessage(jid, {
      document: buffer, mimetype: 'application/octet-stream',
      fileName: path.basename(filePath), caption: finalCaption,
    }, { quoted: msg });
  } else if (lower.match(/\.(jpg|jpeg|png|webp|gif)$/)) {
    await sock.sendMessage(jid, { image: buffer, caption: finalCaption }, { quoted: msg });
  } else {
    try {
      await sock.sendMessage(jid, { video: buffer, mimetype: 'video/mp4', caption: finalCaption }, { quoted: msg });
    } catch {
      await sock.sendMessage(jid, {
        document: buffer, mimetype: 'application/octet-stream',
        fileName: path.basename(filePath), caption: finalCaption,
      }, { quoted: msg });
    }
  }

  await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
}

module.exports = { downloadPinterestImage, handlePinterest };
