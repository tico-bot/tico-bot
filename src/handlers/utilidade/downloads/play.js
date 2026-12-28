'use strict';

const fs = require('fs');
const { sendPlayInteractiveMenu } = require('../play-interactive');
const { escolherAvisoInterativo } = require('../avisos-interativos');
const { localMediaCache } = require('../../../services/tico-media/local-cache');
const { ticoPlaylistService } = require('../../../services/tico-vip-comunidade/playlist');
const { getSenderJid } = require('../../../utils/identity');
const { enviarMensagemSemCartao } = require('../../diversao/tico-ui');
const { formatarCartaoTicoOrnamentado, compactarCabecalhoCartaoTico } = require('../../../utils/mensagens');
const { embedMp3Metadata, buildTicoDocumentFileName } = require('../../../services/tico-media/audio-metadata');

const {
  findPendingMusicByToken,
  getPendingMusicKeys,
  findPendingMusicForMessage,
  storePendingMusicForMessage,
} = require('./pendentes');
const { log } = require('./log');
const { aceitarLinkDownload } = require('./rede');
const { getFfmpegPath, getYtDlpArgs, getYtDlpPath, ytDlp, ffmpeg } = require('./binarios');
const { createYoutubeCookieContext, argsWithoutYoutubeCookies } = require('./cookies');
const { SIZE_LIMIT, buildPlayMp4Caption } = require('./legendas');
const { downloadYoutubeMusicWithCacheIdentity } = require('./youtube');
const { playTmpPath, safeDel } = require('./temporarios');

function formatarResultadoPlay(texto) {
  const linhas = String(texto || '').split(/\r?\n/u);
  if (linhas.length && /RESULTADO DA BUSCA MUSICAL/i.test(linhas[0])) {
    linhas.shift();
  }

  return compactarCabecalhoCartaoTico(
    formatarCartaoTicoOrnamentado('🎧 MÚSICA ENCONTRADA', linhas)
  );
}

async function enviarApresentacaoPlay(sock, jid, msg, {
  texto,
  cardBuffer = null,
  getPrefix,
  modoInterativo = true,
  interactiveToken = null,
} = {}) {
  const P = typeof getPrefix === 'function' ? getPrefix(jid) : '/';
  const textoResumo = formatarResultadoPlay(
    String(texto || '') +
    '\n\n*MAIS OPÇÕES*\n' +
    P + 'playmp4 — receber esta música em vídeo\n' +
    P + 'playdoc — receber esta faixa como arquivo MP3\n\n' +
    'Estas opções ficam disponíveis por 10 minutos.'
  );

  // A ficha é enviada como texto independente. Não depende de uma legenda
  // de imagem nem da entrega do relay Native Flow para acompanhar o áudio.
  await enviarMensagemSemCartao(sock, jid, { text: textoResumo }, { quoted: msg });

  if (!modoInterativo) return { resumoEnviado: true, menuEnviado: false };

  let menuEnviado = false;
  try {
    const playlistAccess = interactiveToken
      ? await ticoPlaylistService.checkAvailability(jid).catch(() => ({ available: false }))
      : { available: false };
    menuEnviado = await sendPlayInteractiveMenu(sock, jid, {
      bodyText: '🎛️ Escolha como deseja receber esta música.',
      imageBuffer: cardBuffer,
      interactiveToken,
      playlistEnabled: playlistAccess.available,
    });
  } catch (err) {
    log.warn('[play] Não foi possível enviar os botões interativos; a ficha e os comandos alternativos já foram enviados:', err.message);
  }

  if (!menuEnviado) {
    log.warn('[play] Botões interativos indisponíveis; use /playmp4 ou /playdoc na ficha da música.');
  }

  return { resumoEnviado: true, menuEnviado };
}

// !som (também atendido pelo alias !play, roteado aqui pelo router.js)
async function handleSomInternal(sock, msg, jid, caption, getPrefix, pendingMusic, interfaceOptions = {}) {
  const P = getPrefix(jid);
  // A regex precisa remover tanto "som" quanto "play", já que o router.js
  // manda os dois comandos pra esse mesmo handler. Antes só "som" era
  // reconhecido, então "!play nome da musica" caía aqui sem o prefixo ser
  // removido — "nome" virava "!play nome da musica" (comando incluso),
  // e era isso que ia parar na busca do yt-dlp.
  const nome = caption.replace(/^[!.,\/]*(som|play)\s*/i, '').trim();
  if (!nome) {
    return sock.sendMessage(jid, { text: `⚠️ *QUAL MÚSICA VOCÊ PROCURA?*\nEnvie o nome da faixa e, se souber, o artista.\nEx.: *${P}som Ela Deixou um Bilhete* ou *${P}play Ela Deixou um Bilhete*` }, { quoted: msg });
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  let audioBuffer = null;
  let meta = null;
  let cacheKey = null;
  let cardBuffer = null;
  const cachedAudio = await localMediaCache.getAudio(nome).catch(error => {
    log.warn('[play-cache] Não foi possível consultar o cache local:', error.message);
    return null;
  });
  if (cachedAudio) {
    audioBuffer = cachedAudio.audioBuffer;
    meta = cachedAudio.meta;
    cacheKey = cachedAudio.cacheKey;
    cardBuffer = cachedAudio.thumbnailBuffer;
    log.info('[play-cache] Música recuperada do cache local:', meta?.title || nome);
  } else {
    const resolved = await downloadYoutubeMusicWithCacheIdentity(nome, jid);
    if (resolved?.errorText) {
      return sock.sendMessage(jid, { text: resolved.errorText }, { quoted: msg });
    }
    audioBuffer = resolved.audioBuffer;
    meta = resolved.meta;
    cacheKey = resolved.cacheKey;
    cardBuffer = resolved.cardBuffer;
  }

  const titulo      = meta?.title || nome;
  const autor       = meta?.uploader || meta?.channel || meta?.artist || null;
  const album       = meta?.album || null;
  const artistaTag  = meta?.artist || (Array.isArray(meta?.artists)
    ? meta.artists.filter(value => typeof value === 'string' && value.trim()).join(', ')
    : '') || meta?.uploader || meta?.channel || 'Tico';
  audioBuffer = await embedMp3Metadata(audioBuffer, {
    title: titulo,
    artist: artistaTag,
    album,
    genre: meta?.genre || meta?.genres?.[0],
    date: meta?.release_year || meta?.release_date?.slice?.(0, 4),
    track: meta?.track_number || meta?.track,
  }, { ffmpegBin: getFfmpegPath() });
  log.info('[play] Metadados ID3 adicionados ao MP3 com identificação do Tico.');
  const durSec      = meta?.duration || 0;
  const durStr      = durSec ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : '—';
  const views       = meta?.view_count  ? Number(meta.view_count).toLocaleString('pt-BR')  : null;
  const likes       = meta?.like_count  ? Number(meta.like_count).toLocaleString('pt-BR')  : null;
  const comments    = meta?.comment_count ? Number(meta.comment_count).toLocaleString('pt-BR') : null;
  const fileSize    = `${(audioBuffer.length / 1024 / 1024).toFixed(1)} MB`;
  const tags        = meta?.tags?.length ? meta.tags.slice(0, 5).map(t => `#${t}`).join(' ') : null;
  const uploadDate  = meta?.upload_date
    ? `${meta.upload_date.slice(6,8)}/${meta.upload_date.slice(4,6)}/${meta.upload_date.slice(0,4)}`
    : null;
  const videoUrl    = meta?.webpage_url || meta?.url || null;

  const pendenciaMusica = { audioBuffer, titulo, meta, nome, cacheKey };
  storePendingMusicForMessage(pendingMusic, msg, pendenciaMusica);

  let texto = `🎧 *RESULTADO DA BUSCA MUSICAL*\n\n`;
  texto += `🔎 *Busca:* _${nome}_\n\n`;
  texto += `🎵 *Título:* _${titulo}_\n`;
  if (autor)      texto += `👤 *Artista/Canal:* _${autor}_\n`;
  if (album)      texto += `💿 *Álbum:* _${album}_\n`;
  texto += `⏱️ *Duração:* ${durStr}\n`;
  if (uploadDate) texto += `📅 *Postado em:* ${uploadDate}\n`;
  texto += `🎚️ *Qualidade:* MP3 192kbps\n`;
  texto += `💾 *Tamanho:* ${fileSize}\n`;
  if (views || likes || comments) texto += `\n`;
  if (views)    texto += `👁️ *Views:* ${views}\n`;
  if (likes)    texto += `❤️ *Curtidas:* ${likes}\n`;
  if (comments) texto += `💬 *Comentários:* ${comments}\n`;
  if (tags)     texto += `\n🏷️ *Tags:* ${tags}\n`;
  if (videoUrl) texto += `\n🔗 ${videoUrl}\n`;
  const modoInterativo = interfaceOptions?.modoInterface === 'interativo';

  await enviarApresentacaoPlay(sock, jid, msg, {
    texto,
    cardBuffer,
    getPrefix,
    modoInterativo,
    interactiveToken: pendenciaMusica.interactiveToken,
  });
  await sock.sendMessage(jid, { audio: audioBuffer, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
  await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
  log.info(`✅ Música "${titulo}" enviada!`);
}

async function handleSom(sock, msg, jid, caption, getPrefix, pendingMusic, interfaceOptions = {}) {
  const query = String(caption || '').replace(/^[!.,\/]*(som|play)\s*/i, '').trim();
  return localMediaCache.withQueryLock(query, () =>
    handleSomInternal(sock, msg, jid, caption, getPrefix, pendingMusic, interfaceOptions)
  );
}

// ──────────────────────────────────────────────────────────────────────────────

async function handlePlaylistSave(sock, msg, jid, pendingMusic, interactiveToken) {
  const token = String(interactiveToken || '').trim().toLowerCase();
  if (!/^[a-f0-9]{16}$/.test(token)) {
    return sock.sendMessage(jid, {
      text: '⚠️ Não consegui identificar a música deste botão. Faça uma nova pesquisa com /play.',
    }, { quoted: msg });
  }

  const pending = findPendingMusicByToken(pendingMusic, token);
  if (!pending) {
    return sock.sendMessage(jid, {
      text: '⌛ Esta opção expirou. Pesquise novamente com /play para salvar a música.',
    }, { quoted: msg });
  }

  const senderKeys = getPendingMusicKeys(msg);
  if (!senderKeys.some(key => pending.interactiveOwnerKeys?.has(key))) {
    return sock.sendMessage(jid, {
      text: '🔒 Este botão pertence a quem fez a pesquisa. Use /play para escolher sua própria música.',
    }, { quoted: msg });
  }

  const result = await ticoPlaylistService.saveTrack(getSenderJid(msg), pending, jid);
  if (result.ok && result.status === 'ALREADY_SAVED') {
    return sock.sendMessage(jid, {
      text: 'ℹ️ *JÁ ESTÁ NA PLAYLIST*\n' + result.track.title + '\n📚 ' + result.count + '/' + result.limit + ' músicas.',
    }, { quoted: msg });
  }
  if (result.ok && result.status === 'SAVED') {
    return sock.sendMessage(jid, {
      text: '✅ *ADICIONADA À PLAYLIST*\n' + result.track.title + '\n📚 ' + result.count + '/' + result.limit + ' músicas.',
    }, { quoted: msg });
  }

  const messages = {
    COMMUNITY_ONLY: '🎧 O Tico Playlist é um benefício exclusivo do Tico VIP Comunidade.',
    GROUP_NOT_LINKED: '🔒 Este grupo não está vinculado à assinatura do Tico VIP Comunidade.',
    LOCAL_ONLY: '⚠️ O Tico Playlist não está disponível no momento.',
    SUBSCRIPTION_UNAVAILABLE: '⚠️ Não consegui confirmar a assinatura do Tico VIP Comunidade agora. Tente novamente.',
    INACTIVE_SUBSCRIPTION: '🔒 O Tico Playlist exige uma assinatura ativa do Tico VIP Comunidade.',
    DEDICATED_NUMBER_NOT_CONFIGURED: '⏳ O Tico Playlist será liberado após configurar o número dedicado desta assinatura.',
    INVALID_USER: '⚠️ Não consegui identificar sua conta do WhatsApp para salvar esta música.',
    MUSIC_UNAVAILABLE: '⚠️ Não foi possível recuperar o áudio desta pesquisa. Faça uma nova busca.',
    LOCAL_STORAGE_UNAVAILABLE: '⚠️ O Tico Playlist não está disponível no momento.',
    PLAYLIST_FULL: '🎵 Sua playlist atingiu o limite de ' + result.limit + ' músicas. Remova uma faixa antes de adicionar outra.',
    SAVE_CONFLICT: '⚠️ A playlist foi alterada ao mesmo tempo. Tente salvar novamente.',
  };
  return sock.sendMessage(jid, {
    text: messages[result.reason] || '⚠️ Não foi possível adicionar esta música à playlist.',
  }, { quoted: msg });
}

// !playmp4
async function handlePlayMp4(sock, msg, jid, getPrefix, pendingMusic, interactiveToken = null) {
  const pending = interactiveToken
    ? findPendingMusicByToken(pendingMusic, interactiveToken)
    : findPendingMusicForMessage(pendingMusic, msg);
  const P = getPrefix(jid);
  if (!pending) return sock.sendMessage(jid, { text: `⚠️ *NENHUMA MÚSICA RECENTE*\nPrimeiro pesquise com *${P}play <música>*. Depois use *${P}playmp4* ou *${P}playdoc* em até 10 minutos.` }, { quoted: msg });
  if (interactiveToken && !getPendingMusicKeys(msg).some(key => pending.interactiveOwnerKeys?.has(key))) {
    const identity = getPendingMusicKeys(msg)[0] || 'desconhecido';
    if (!pending.interactiveWarnings.has(identity)) {
      pending.interactiveWarnings.add(identity);
      const aviso = escolherAvisoInterativo([
        '😅 Opa! Essa música foi escolhida por outra pessoa. Cada um com a sua pesquisa, DJ curioso! 🎧',
        '🎧 Calma, DJ! Essa pesquisa tem dono. Faz a tua busca e monta a tua própria playlist! 😎',
        '🎶 Essa faixa já tem responsável! Deixa quem pesquisou decidir como quer recebê-la. 😉',
        '😂 A cabine do DJ está ocupada! Esse botão pertence a quem começou a pesquisa musical.',
        '🪩 Segura a mixagem! A música foi escolhida por outra pessoa. Abre o teu /play para escolher a próxima!',
      ], pending.ultimoAvisoInterativo);
      pending.ultimoAvisoInterativo = aviso;
      return sock.sendMessage(jid, { text: aviso }, { quoted: msg });
    }
    return;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  let videoBuffer = null;
  if (pending.cacheKey) {
    try {
      videoBuffer = await localMediaCache.getVideo(pending.cacheKey);
    } catch (error) {
      log.warn('[play-cache] Não foi possível consultar o MP4 local:', error.message);
    }
  }
  const videoFromCache = Boolean(videoBuffer);
  if (videoFromCache) {
    log.info('[play-cache] Vídeo MP4 recuperado do cache local:', pending.titulo || pending.nome);
  } else {
  const ytdlp = await getYtDlpPath();
  const ffmpegBin = getFfmpegPath();
  const { randomUUID } = require('crypto');
  const id = randomUUID();
  const rawPath = playTmpPath(id, '_raw.mp4');
  const outPath = playTmpPath(id, '_out.mp4');
  let target = pending.meta?.webpage_url || `ytsearch1:${pending.nome} official video`;
  if (target.startsWith('http')) {
    target = await aceitarLinkDownload(sock, msg, jid, target);
    if (!target) return;
  }

  const { cookieArgs, cleanup: cleanupCookie } = createYoutubeCookieContext(id);
  const dlArgs = [...getYtDlpArgs(), '--no-playlist', '-f', 'bestvideo+bestaudio/best', '--merge-output-format', 'mp4', '--max-filesize', '120m', ...cookieArgs, '-o', rawPath, target];
  let downloadResult;
  try {
    downloadResult = await ytDlp(ytdlp, dlArgs, 180000, { groupId: jid });
    if (!downloadResult.ok && cookieArgs.length && /sign in to confirm|login_required|confirm you.re not a bot/i.test(downloadResult.stderr || '')) {
      log.warn('[yt-dlp] YouTube recusou a sessão enviada no playmp4; tentando uma vez sem cookies.');
      downloadResult = await ytDlp(ytdlp, argsWithoutYoutubeCookies(dlArgs), 120000, { groupId: jid });
    }
  } finally {
    cleanupCookie();
  }
  const { ok: dlOk } = downloadResult;

  if (!dlOk || !fs.existsSync(rawPath)) {
    safeDel(rawPath, outPath);
    return sock.sendMessage(jid, { text: '❌ *VÍDEO DA MÚSICA NÃO DISPONÍVEL*\nNão consegui recuperar o vídeo desta faixa. Tente pesquisar a música novamente.' }, { quoted: msg });
  }

  const encOk = await ffmpeg(ffmpegBin, [
    '-y', '-i', rawPath,
    '-c:v', 'libx264', '-profile:v', 'baseline', '-level', '3.1',
    '-preset', 'fast', '-crf', '28',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k',
    '-movflags', '+faststart', '-max_muxing_queue_size', '1024', outPath
  ]);

  safeDel(rawPath);
  if (!encOk || !fs.existsSync(outPath)) return sock.sendMessage(jid, { text: '❌ *NÃO CONSEGUI PREPARAR O VÍDEO*\nA faixa foi localizada, mas a conversão para MP4 falhou.' }, { quoted: msg });

  videoBuffer = fs.readFileSync(outPath);
  safeDel(outPath);
  }

  if (videoBuffer.length > SIZE_LIMIT) return sock.sendMessage(jid, { text: '⚠️ *VÍDEO ACIMA DO LIMITE*\nO arquivo ultrapassa os 64 MB aceitos pelo WhatsApp.' }, { quoted: msg });
  if (!videoFromCache && pending.cacheKey) {
    try {
      const saved = await localMediaCache.saveVideo(pending.cacheKey, videoBuffer);
      if (saved) log.info('[play-cache] Vídeo MP4 salvo no cache local:', pending.titulo || pending.nome);
    } catch (error) {
      log.warn('[play-cache] Não foi possível salvar o MP4 localmente:', error.message);
    }
  }

  const finalCaption = buildPlayMp4Caption(pending.meta, pending, videoBuffer.length);

  await enviarMensagemSemCartao(sock, jid, {
    video: videoBuffer,
    mimetype: 'video/mp4',
    caption: finalCaption,
  }, { quoted: msg });
  await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
}

// ──────────────────────────────────────────────────────────────────────────────

// !playdoc
async function handlePlayDoc(sock, msg, jid, getPrefix, pendingMusic, interactiveToken = null) {
  const pending = interactiveToken
    ? findPendingMusicByToken(pendingMusic, interactiveToken)
    : findPendingMusicForMessage(pendingMusic, msg);
  const P = getPrefix(jid);
  if (!pending) return sock.sendMessage(jid, { text: `⚠️ *NENHUMA MÚSICA RECENTE*\nPrimeiro pesquise com *${P}play <música>*. Depois use *${P}playmp4* ou *${P}playdoc* em até 10 minutos.` }, { quoted: msg });
  if (interactiveToken && !getPendingMusicKeys(msg).some(key => pending.interactiveOwnerKeys?.has(key))) {
    const identity = getPendingMusicKeys(msg)[0] || 'desconhecido';
    if (!pending.interactiveWarnings.has(identity)) {
      pending.interactiveWarnings.add(identity);
      const aviso = escolherAvisoInterativo([
        '😅 Opa! Essa música foi escolhida por outra pessoa. Cada um com a sua pesquisa, DJ curioso! 🎧',
        '🎧 Calma, DJ! Essa pesquisa tem dono. Faz a tua busca e monta a tua própria playlist! 😎',
        '🎶 Essa faixa já tem responsável! Deixa quem pesquisou decidir como quer recebê-la. 😉',
        '😂 A cabine do DJ está ocupada! Esse botão pertence a quem começou a pesquisa musical.',
        '🪩 Segura a mixagem! A música foi escolhida por outra pessoa. Abre o teu /play para escolher a próxima!',
      ], pending.ultimoAvisoInterativo);
      pending.ultimoAvisoInterativo = aviso;
      return sock.sendMessage(jid, { text: aviso }, { quoted: msg });
    }
    return;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  const meta = pending.meta;

  const titulo      = meta?.title || pending.titulo || pending.nome;
  const autor       = meta?.uploader || meta?.channel || meta?.artist || null;
  const album       = meta?.album || null;
  const durSec      = meta?.duration || 0;
  const durStr      = durSec ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : null;
  const views       = meta?.view_count    ? Number(meta.view_count).toLocaleString('pt-BR')    : null;
  const likes       = meta?.like_count    ? Number(meta.like_count).toLocaleString('pt-BR')    : null;
  const comments    = meta?.comment_count ? Number(meta.comment_count).toLocaleString('pt-BR') : null;
  const fileSize    = `${(pending.audioBuffer.length / 1024 / 1024).toFixed(1)} MB`;
  const tags        = meta?.tags?.length  ? meta.tags.slice(0, 5).map(t => `#${t}`).join(' ') : null;
  const uploadDate  = meta?.upload_date
    ? `${meta.upload_date.slice(6,8)}/${meta.upload_date.slice(4,6)}/${meta.upload_date.slice(0,4)}`
    : null;
  const videoUrl    = meta?.webpage_url || null;

  let docCaption = '┏━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┓\n┋✦ 📄 MP3 PRONTO ✦\n┗━━ ⋆｡𖦹°⭒✦⭒°𖦹｡⋆ ━━┛\n\n📍 *Formato:* MP3\n';
  docCaption += `🎵 *Título:* ${titulo}\n`;
  if (autor)      docCaption += `👤 *Artista/Canal:* ${autor}\n`;
  if (album)      docCaption += `💿 *Álbum:* ${album}\n`;
  if (durStr)     docCaption += `⏱️ *Duração:* ${durStr}\n`;
  if (uploadDate) docCaption += `📅 *Postado em:* ${uploadDate}\n`;
  docCaption += `🎚️ *Qualidade:* MP3 192kbps\n`;
  docCaption += `💾 *Tamanho:* ${fileSize}\n`;
  if (views || likes || comments) docCaption += `\n`;
  if (views)    docCaption += `👁️ *Views:* ${views}\n`;
  if (likes)    docCaption += `❤️ *Curtidas:* ${likes}\n`;
  if (comments) docCaption += `💬 *Comentários:* ${comments}\n`;
  if (tags)     docCaption += `\n🏷️ *Tags:* ${tags}\n`;
  if (videoUrl) docCaption += `\n🔗 ${videoUrl}`;

  const fileName = buildTicoDocumentFileName(titulo);

  await sock.sendMessage(jid, {
    document: pending.audioBuffer,
    mimetype: 'audio/mpeg',
    fileName,
    caption: docCaption
  }, { quoted: msg });

  await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
}

module.exports = {
  formatarResultadoPlay,
  enviarApresentacaoPlay,
  handleSom,
  handlePlaylistSave,
  handlePlayMp4,
  handlePlayDoc,
};
