'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');
const sharp = require('sharp');
const { localMediaCache } = require('../../../services/tico-media/local-cache');
const { VIDEO_INPUT_MAX_SECONDS } = require('../../../services/tico-media/video-policy');
const { fetchBuffer } = require(path.join(__dirname, '..', '..', '..', 'fetchurl'));

const { log } = require('./log');
const { expandirUrl } = require('./rede');
const { getYtDlpArgs, getYtDlpPath, ytDlp } = require('./binarios');
const { getSplayPlatform, buildSplayVideoArgs } = require('./plataformas');
const {
  createTikTokCookieContext,
  createInstagramCookieContext,
  createXCookieContext,
  createYoutubeCookieContext,
  argsWithoutYoutubeCookies,
} = require('./cookies');
const { parseYtDlpJson, getMusicNotFoundMessage, getYtDlpUserError } = require('./metadados');
const { SIZE_LIMIT } = require('./legendas');
const { tmpPath, playTmpPath, safeDel } = require('./temporarios');

// ──────────────────────────────────────────────────────────────────────────────

async function downloadYoutubeMusicWithCacheIdentity(nome, jid, options = {}) {
  const ytdlp = await getYtDlpPath();
  const { randomUUID } = require('crypto');
  const id = randomUUID();
  const outTemplate = playTmpPath(id, '.%(ext)s');
  const searchSuffix = options.searchSuffix === undefined ? ' official audio' : String(options.searchSuffix);
  const searchTarget = `ytsearch1:${nome}${searchSuffix ? ' ' + searchSuffix.trim() : ''}`;
  const cookieContext = createYoutubeCookieContext(id);
  const cookiesProvided = cookieContext.cookieArgs.length > 0;
  let activeCookieArgs = [...cookieContext.cookieArgs];
  let retriedWithoutCookies = false;
  let result = null;

  try {
    // No PC local, identifica o ID antes de descarregar. No Render, mantém o fluxo
    // antigo de uma só operação e não faz consultas extras, pois o cache está desligado.
    let resolvedMeta = null;
    if (localMediaCache.enabled) {
      const lookupArgs = [
        ...getYtDlpArgs(), '--no-playlist', '--skip-download', '--print-json',
        '-o', 'dummy', ...activeCookieArgs, searchTarget,
      ];
      let lookup = await ytDlp(ytdlp, lookupArgs, 45000, { groupId: jid });
      if (!lookup.ok && cookiesProvided &&
          /sign in to confirm|login_required|confirm you.re not a bot/i.test(lookup.stderr || '')) {
        retriedWithoutCookies = true;
        activeCookieArgs = [];
        log.warn('[play-cache] YouTube recusou os cookies durante a identificação; tentando sem sessão.');
        lookup = await ytDlp(ytdlp, argsWithoutYoutubeCookies(lookupArgs), 45000, { groupId: jid });
      }
      resolvedMeta = lookup.ok ? parseYtDlpJson(lookup.stdout) : null;
    }
    const sourceIdentity = resolvedMeta?.id || resolvedMeta?.webpage_url || null;

    const resolveOrDownload = async () => {
      if (sourceIdentity) {
        const cached = await localMediaCache.getAudioBySourceId(sourceIdentity, nome).catch(error => {
          log.warn('[play-cache] Falha ao procurar pelo ID de origem:', error.message);
          return null;
        });
        if (cached) {
          log.info('[play-cache] Faixa identificada pelo ID do YouTube; reutilizando o MP3:', cached.meta?.title || nome);
          result = {
            audioBuffer: cached.audioBuffer,
            meta: cached.meta,
            cacheKey: cached.cacheKey,
            cardBuffer: cached.thumbnailBuffer,
            fromCache: true,
          };
          return;
        }
      }

      // Se os metadados foram obtidos, baixa o URL exacto do resultado identificado.
      // Se a pesquisa leve falhou, mantém o comportamento antigo de busca directa.
      const downloadTarget = resolvedMeta?.webpage_url || searchTarget;
      const dlArgs = [
        ...getYtDlpArgs(), '--no-playlist', '-x', '--audio-format', 'mp3',
        '--audio-quality', '0', '--match-filter', '!is_live', '--print-json',
        '--max-filesize', '50m', ...activeCookieArgs, '-o', outTemplate, downloadTarget,
      ];
      let download = await ytDlp(ytdlp, dlArgs, 120000, { groupId: jid });
      if (!download.ok && activeCookieArgs.length &&
          /sign in to confirm|login_required|confirm you.re not a bot/i.test(download.stderr || '')) {
        retriedWithoutCookies = true;
        log.warn('[yt-dlp] YouTube recusou os cookies; tentando uma vez sem sessão.');
        download = await ytDlp(ytdlp, argsWithoutYoutubeCookies(dlArgs), 90000, { groupId: jid });
      }
      if (!download.ok) {
        result = {
          errorText: getYtDlpUserError(
            download.stderr,
            getMusicNotFoundMessage(nome),
            { cookiesProvided, retriedWithoutCookies }
          ),
        };
        return;
      }

      const base = outTemplate.replace('.%(ext)s', '');
      const finalPath = ['.mp3', '.m4a', '.opus', '.ogg', '.webm']
        .map(extension => base + extension)
        .find(filePath => fs.existsSync(filePath)) || null;
      if (!finalPath) {
        result = {
          errorText: getMusicNotFoundMessage(nome),
        };
        return;
      }

      const audioBuffer = fs.readFileSync(finalPath);
      safeDel(finalPath);
      if (!audioBuffer.length || audioBuffer.length > SIZE_LIMIT) {
        result = {
          errorText: '⚠️ *ARQUIVO ACIMA DO LIMITE*\\nO áudio está vazio ou ultrapassa o limite de 64 MB aceito pelo WhatsApp.',
        };
        return;
      }

      const downloadedMeta = parseYtDlpJson(download.stdout);
      const meta = { ...(resolvedMeta || {}), ...(downloadedMeta || {}) };
      let cardBuffer = null;
      const thumbUrl = meta?.thumbnail ||
        (meta?.thumbnails?.length ? meta.thumbnails[meta.thumbnails.length - 1]?.url : null);
      if (thumbUrl) {
        try {
          const thumbBuffer = await fetchBuffer(thumbUrl);
          const baseImage = await sharp(thumbBuffer)
            .resize(800, 450, { fit: 'cover', position: 'centre' })
            .jpeg({ quality: 85 })
            .toBuffer();
          const overlay = Buffer.from('<svg width="800" height="450" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="50%" stop-color="black" stop-opacity="0"/><stop offset="100%" stop-color="black" stop-opacity="0.82"/></linearGradient></defs><rect width="800" height="450" fill="url(#g)"/></svg>');
          cardBuffer = await sharp(baseImage)
            .composite([{ input: overlay, blend: 'over' }])
            .jpeg({ quality: 88 })
            .toBuffer();
        } catch {}
      }
      if (!cardBuffer) {
        try {
          const svg = Buffer.from('<svg width="800" height="450" xmlns="http://www.w3.org/2000/svg"><rect width="800" height="450" fill="#0f3460"/></svg>');
          cardBuffer = await sharp(svg).jpeg({ quality: 90 }).toBuffer();
        } catch {}
      }

      let cacheKey = null;
      try {
        const saved = await localMediaCache.saveAudio(nome, {
          audioBuffer,
          meta,
          thumbnailBuffer: cardBuffer,
        });
        cacheKey = saved?.cacheKey || null;
        if (cacheKey) log.info('[play-cache] Áudio salvo no cache local:', meta?.title || nome);
      } catch (error) {
        log.warn('[play-cache] Não foi possível salvar o áudio localmente:', error.message);
      }
      result = { audioBuffer, meta, cacheKey, cardBuffer, fromCache: false };
    };

    if (sourceIdentity && localMediaCache.enabled) {
      await localMediaCache.withSourceLock(sourceIdentity, resolveOrDownload);
    } else {
      await resolveOrDownload();
    }
  } finally {
    cookieContext.cleanup();
    safeDel(outTemplate.replace('.%(ext)s', '') + '.mp3');
    safeDel(outTemplate.replace('.%(ext)s', '') + '.m4a');
    safeDel(outTemplate.replace('.%(ext)s', '') + '.opus');
    safeDel(outTemplate.replace('.%(ext)s', '') + '.ogg');
    safeDel(outTemplate.replace('.%(ext)s', '') + '.webm');
  }

  return result || {
    errorText: '❌ *NÃO CONSEGUI LOCALIZAR A MÚSICA*\\nTente novamente ou acrescente o nome do artista.',
  };
}

async function getYoutubeAudioForSticker(query, jid) {
  const nome = String(query || '').trim();
  if (!nome) return { errorText: 'Informe o som que deseja pesquisar no YouTube.' };

  return localMediaCache.withQueryLock(nome, async () => {
    const cached = await localMediaCache.getAudio(nome).catch(error => {
      log.warn('[splay-cache] Não foi possível consultar o cache local:', error.message);
      return null;
    });
    if (cached?.audioBuffer?.length) {
      return {
        audioBuffer: cached.audioBuffer,
        meta: cached.meta || {},
        cacheKey: cached.cacheKey || null,
        fromCache: true,
      };
    }

    // Diferente do /play, o /splay procura o som exactamente como foi pedido,
    // sem acrescentar "official audio" à pesquisa (ex.: efeitos e memes sonoros).
    return downloadYoutubeMusicWithCacheIdentity(nome, jid, { searchSuffix: '' });
  });
}

async function downloadVideoForSoundSticker(input, jid) {
  let rawLink = String(input || '').trim().replace(/^<|>$/g, '').replace(/[),.!?;]+$/g, '');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(rawLink)) rawLink = 'https://' + rawLink;
  const initialPlatform = getSplayPlatform(rawLink);
  if (!initialPlatform) {
    return {
      errorText: '❌ *LINK NÃO SUPORTADO PELO /SPLAY*\\nUse um vídeo do TikTok, Instagram, YouTube, Facebook ou X/Twitter. O link precisa começar com https://.',
    };
  }

  const id = crypto.randomUUID();
  const outputTemplate = tmpPath(id, '_splay.%(ext)s');
  let cookieContext = null;

  try {
    // Valida DNS/endereços públicos e segue apenas redirecionamentos HTTPS validados.
    const link = await expandirUrl(rawLink);
    const platform = getSplayPlatform(link);
    if (!platform || platform !== initialPlatform) {
      return {
        errorText: '❌ O link redirecionou para um endereço que não pertence à mesma plataforma. Envie o link original da publicação.',
      };
    }

    if (platform === 'tiktok') cookieContext = createTikTokCookieContext(id);
    else if (platform === 'instagram') cookieContext = createInstagramCookieContext(id);
    else if (platform === 'x') cookieContext = createXCookieContext(id);
    else if (platform === 'youtube') cookieContext = createYoutubeCookieContext(id);

    const ytdlp = await getYtDlpPath();
    const args = buildSplayVideoArgs({
      baseArgs: [...getYtDlpArgs(), '--print-json'],
      cookieFilePath: cookieContext?.cookieFilePath || cookieContext?.cookieArgs?.[1] || null,
      outputPath: outputTemplate,
      link,
    });
    const result = await ytDlp(ytdlp, args, 180000, { groupId: jid });
    const base = outputTemplate.replace('.%(ext)s', '');
    const extensions = ['.mp4', '.mkv', '.webm', '.mov', '.m4v', '.flv', '.avi'];
    const filePath = extensions.map(ext => base + ext).find(file => fs.existsSync(file));

    if (!result.ok || !filePath) {
      const diagnostic = String(result.stderr || result.stdout || '');
      if (/does not pass filter|match.?filter|duration.*(?:long|greater|exceed|limit)|longer than/i.test(diagnostic)) {
        return {
          errorText: '⏱️ O vídeo precisa ter até *' + VIDEO_INPUT_MAX_SECONDS + ' segundos*. Envie um link para um trecho mais curto.',
        };
      }
      if (/login|cookie|authentication|sign in|checkpoint|private|HTTP Error 401|HTTP Error 403/i.test(diagnostic)) {
        const label = platform === 'instagram' ? 'Instagram' : platform === 'tiktok' ? 'TikTok' : platform === 'x' ? 'X/Twitter' : platform === 'youtube' ? 'YouTube' : 'Facebook';
        return {
          errorText: '🔒 A publicação exige acesso ou login no *' + label + '*. Tente um vídeo público ou atualize os cookies dessa plataforma.',
        };
      }
      if (/no video formats|requested format not available|no suitable formats|does not contain a video|no videos/i.test(diagnostic)) {
        return {
          errorText: '🎞️ Não encontrei um vídeo com áudio nesse link. O /splay aceita Reels, Shorts e publicações em vídeo, não imagens ou carrosséis.',
        };
      }
      return {
        errorText: '❌ Não consegui baixar esse vídeo. Confira se o link é público, válido e contém áudio.',
      };
    }

    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 1000) {
      return { errorText: '❌ A plataforma devolveu um vídeo vazio ou inválido.' };
    }
    if (stat.size > 80 * 1024 * 1024) {
      return { errorText: '📦 O vídeo excede o limite de 80 MB do /splay. Tente uma publicação menor.' };
    }

    const meta = parseYtDlpJson(result.stdout);
    return {
      videoBuffer: fs.readFileSync(filePath),
      ext: path.extname(filePath).slice(1).toLowerCase() || 'mp4',
      meta: meta || {},
      platform,
      sourceUrl: link,
    };
  } catch (error) {
    log.warn('[splay-link] Falha ao obter vídeo da rede social:', error.message);
    return {
      errorText: '❌ Não consegui acessar esse link. Verifique se a publicação está pública e tente novamente.',
    };
  } finally {
    cookieContext?.cleanup?.();
    const outputDir = path.dirname(outputTemplate);
    const prefix = path.basename(outputTemplate).replace('.%(ext)s', '');
    try {
      for (const name of fs.readdirSync(outputDir)) {
        if (name.startsWith(prefix)) safeDel(path.join(outputDir, name));
      }
    } catch { /* diretório temporário ainda não criado */ }
  }
}

module.exports = {
  downloadYoutubeMusicWithCacheIdentity,
  getYoutubeAudioForSticker,
  downloadVideoForSoundSticker,
};
