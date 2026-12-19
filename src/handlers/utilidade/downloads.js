const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');
const axios = require('axios');
const dns = require('node:dns').promises;
const https = require('node:https');
const net = require('node:net');
const sharp = require('sharp');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { sendPlayInteractiveMenu } = require('./play-interactive');
const { escolherAvisoInterativo } = require('./avisos-interativos');
const { createYoutubeRequestQueue } = require('../../services/tico-queue');
const { localMediaCache } = require('../../services/tico-media/local-cache');
const { ticoPlaylistService } = require('../../services/tico-vip-comunidade/playlist');
const { getSenderJid, getAlternateSenderJids, normalizarJid } = require('../../utils/identity');
const { isVipGroupActive } = require('../tico-vip');
const { enviarMensagemSemCartao } = require('../diversao/tico-ui');
const {
  formatarCartaoTicoOrnamentado,
  compactarCabecalhoCartaoTico,
} = require('../../utils/mensagens');
const { createTicoStickerMessage } = require('../../services/tico-media/sticker-metadata');
const { embedMp3Metadata, buildTicoDocumentFileName } = require('../../services/tico-media/audio-metadata');
const { VIDEO_INPUT_MAX_SECONDS } = require('../../services/tico-media/video-policy');

const PENDING_MUSIC_TTL_MS = 10 * 60 * 1000;
const MAX_EXTERNAL_RESPONSE_HEADER_SIZE = 64 * 1024;

function getPendingMusicKeys(msg) {
  const senderJid = getSenderJid(msg);
  const candidates = [senderJid, senderJid ? normalizarJid(senderJid) : null, ...getAlternateSenderJids(msg)];
  return [...new Set(candidates.filter(value => typeof value === 'string' && value.trim()))];
}

function findPendingMusicForMessage(pendingMusic, msg) {
  if (!(pendingMusic instanceof Map)) return null;
  for (const key of getPendingMusicKeys(msg)) {
    const pending = pendingMusic.get(key);
    if (pending) return pending;
  }
  return null;
}

function storePendingMusicForMessage(pendingMusic, msg, pending, ttlMs = PENDING_MUSIC_TTL_MS) {
  if (!(pendingMusic instanceof Map)) throw new TypeError('pendingMusic precisa ser um Map.');
  const keys = getPendingMusicKeys(msg);
  if (keys.length === 0) throw new Error('Não foi possível identificar o remetente da música.');
  pending.interactiveToken ||= crypto.randomBytes(8).toString('hex');
  pending.interactiveOwnerKeys = new Set(keys);
  pending.interactiveWarnings ||= new Set();
  for (const key of keys) pendingMusic.set(key, pending);
  const timer = setTimeout(() => {
    for (const key of keys) {
      if (pendingMusic.get(key) === pending) pendingMusic.delete(key);
    }
  }, ttlMs);
  timer.unref?.();
  return keys;
}
const { fetchBuffer } = require(path.join(__dirname, '..', '..', 'fetchurl'));
const { convertVideoToSticker } = require(path.join(__dirname, '..', '..', 'services', 'tico-media', 'stickers'));

const blockedNetworks = new net.BlockList();
[
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].forEach(([address, prefix]) => blockedNetworks.addSubnet(address, prefix, 'ipv4'));
[
  ['::', 128], ['::1', 128], ['64:ff9b:1::', 48], ['100::', 64],
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10],
  ['ff00::', 8],
].forEach(([address, prefix]) => blockedNetworks.addSubnet(address, prefix, 'ipv6'));

let _cachedYtDlpPath = null;
let _cachedFfmpegPath = null;
let _logger = console;

function setLogger(loggerInstance) {
  if (loggerInstance && typeof loggerInstance.info === 'function') {
    _logger = loggerInstance;
  }
}

// warn/error deste módulo NUNCA passam pelo logger injetado (que pode
// estar em modo 'silent', como o pino em bot.js). São falhas reais de
// download (yt-dlp/ffmpeg) — se forem silenciadas, o sintoma vira "o bot
// diz que não encontrou" sem nenhuma pista de por quê. info() continua
// respeitando o logger injetado, para não voltar a poluir o console
// com o volume normal de logs de progresso.
const log = {
  info:  (...a) => _logger.info ? _logger.info(...a) : console.log(...a),
  warn:  (...a) => console.warn(...a),
  error: (...a) => console.error(...a),
};

// O YouTube limita extrações em sequência. Serializa chamadas e aplica cooldown após HTTP 429.
const enqueueYoutubeRequest = createYoutubeRequestQueue({
  minIntervalMs: 8000,
  rateLimitCooldownMs: 60000,
  onWait: (ms) => log.info('[yt-dlp] Aguardando intervalo do YouTube:', Math.ceil(ms / 1000) + 's'),
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isPublicAddress(address, family) {
  const normalized = address.split('%')[0];
  if (family === 6 && normalized.toLowerCase().startsWith('::ffff:')) {
    return isPublicAddress(normalized.slice(7), 4);
  }
  return !blockedNetworks.check(normalized, family === 4 ? 'ipv4' : 'ipv6');
}

async function resolvePublicAddress(hostname) {
  // WHATWG URL pode manter colchetes no hostname IPv6 (ex.: [::1]), mas
  // net.isIP/dns.lookup esperam o endereço sem colchetes.
  const normalizedHost = hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
  const family = net.isIP(normalizedHost);
  const addresses = family
    ? [{ address: normalizedHost, family }]
    : await dns.lookup(normalizedHost, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address: resolved, family: resolvedFamily }) =>
    !isPublicAddress(resolved, resolvedFamily))) {
    throw new Error('O link aponta para um endereço de rede não permitido.');
  }
  return addresses[0];
}

async function validateExternalUrl(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error('O link informado não é válido.');
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) {
    throw new Error('Use um link HTTPS público e sem credenciais.');
  }
  const resolved = await resolvePublicAddress(url.hostname);
  return {
    url,
    lookup: (_hostname, options, callback) => {
      if (options?.all) {
        callback(null, [{ address: resolved.address, family: resolved.family }]);
      } else {
        callback(null, resolved.address, resolved.family);
      }
    },
  };
}

function requestExternalResponse(url, { lookup, headers, requestFn = https.get, timeoutMs = 10_000 } = {}) {
  return new Promise((resolve, reject) => {
    const request = requestFn(url, {
      headers,
      lookup,
      maxHeaderSize: MAX_EXTERNAL_RESPONSE_HEADER_SIZE,
      signal: AbortSignal.timeout(timeoutMs),
    }, resolve);
    request.once('error', reject);
  });
}

async function expandirUrl(urlInicial) {
  let current = urlInicial;
  for (let redirects = 0; redirects <= 5; redirects++) {
    const validated = await validateExternalUrl(current);
    const response = await requestExternalResponse(validated.url, {
      lookup: validated.lookup,
      headers: {
        Range: 'bytes=0-0',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });
    const status = response.statusCode || 0;
    const location = response.headers.location;
    response.destroy();
    if (status >= 300 && status < 400 && location) {
      if (redirects === 5) throw new Error('O link contém redirecionamentos demais.');
      current = new URL(location, validated.url).href;
      continue;
    }
    return validated.url.href;
  }
  throw new Error('Não foi possível validar o destino do link.');
}

async function prepararLinkDownload(link) {
  return expandirUrl(link);
}

async function aceitarLinkDownload(sock, msg, jid, link, {
  formatoCompacto = false,
  formatoAudioCompacto = false,
} = {}) {
  try {
    return await prepararLinkDownload(link);
  } catch (error) {
    log.warn('Link de download recusado:', error.message);
    const texto = `⚠️ ${error.message || 'Não foi possível validar o destino desse link.'}`;
    await sock.sendMessage(jid, {
      text: formatoAudioCompacto
        ? formatarMensagemAudioCompacta(texto)
        : formatoCompacto ? formatarMensagemDownloadCompacta(texto) : texto,
    }, { quoted: msg });
    return null;
  }
}

function getFfmpegPath() {
  if (_cachedFfmpegPath && fs.existsSync(_cachedFfmpegPath)) return _cachedFfmpegPath;

  try {
    const p = require('ffmpeg-static');
    if (p && fs.existsSync(p)) { _cachedFfmpegPath = p; return p; }
  } catch {}

  const candidates = process.platform === 'win32'
    ? ['C:\\ffmpeg\\bin\\ffmpeg.exe', 'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe']
    : ['/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'];

  for (const c of candidates) {
    if (fs.existsSync(c)) { _cachedFfmpegPath = c; return c; }
  }
  return 'ffmpeg';
}

function getFfprobePath() {
  try {
    const s = require('ffprobe-static');
    if (s?.path && fs.existsSync(s.path)) return s.path;
  } catch {}
  const candidates = process.platform === 'win32'
    ? [path.resolve(__dirname, '../node_modules/ffprobe-static/bin/win32/x64/ffprobe.exe')]
    : ['/usr/local/bin/ffprobe', '/usr/bin/ffprobe'];
  for (const c of candidates) { if (fs.existsSync(c)) return c; }
  return 'ffprobe';
}

function getYtDlpRuntimePaths() {
  const projectRoot = path.resolve(__dirname, '..', '..', '..');
  const runtimeRoot = path.join(projectRoot, '.yt-dlp-runtime');
  return {
    pluginRoot: path.join(runtimeRoot, 'python'),
    providerServer: path.join(runtimeRoot, 'bgutil-ytdlp-pot-provider', 'server'),
  };
}

let _warnedMissingYoutubePotProvider = false;

function getYtDlpYouTubeArgs() {
  const args = ['--remote-components', 'ejs:github'];
  const { pluginRoot, providerServer } = getYtDlpRuntimePaths();
  const pluginFile = path.join(pluginRoot, 'yt_dlp_plugins', 'extractor', 'getpot_bgutil_script.py');
  const providerScript = path.join(providerServer, 'build', 'generate_once.js');

  if (fs.existsSync(pluginFile) && fs.existsSync(providerScript)) {
    args.push('--plugin-dirs', pluginRoot);
    args.push('--extractor-args', 'youtubepot-bgutilscript:server_home=' + providerServer);
    args.push('--extractor-args', 'youtube:player-client=mweb');
  } else if (!_warnedMissingYoutubePotProvider) {
    _warnedMissingYoutubePotProvider = true;
    log.warn('[yt-dlp] Provedor PO Token do YouTube não instalado; execute o build para habilitá-lo.');
  }

  const userAgent = process.env.YOUTUBE_USER_AGENT?.trim();
  if (userAgent && userAgent.length <= 1024) args.push('--user-agent', userAgent);
  return args;
}

function getYtDlpFfmpegLocation() {
  if (process.platform === 'win32') {
    const ffmpegPath = getFfmpegPath();
    return ffmpegPath && ffmpegPath !== 'ffmpeg' ? path.dirname(ffmpegPath) : null;
  }

  const { execSync } = require('child_process');
  const resolveBinary = (configured, command) => {
    if (configured && configured !== command && fs.existsSync(configured)) return configured;
    try {
      const located = execSync('which ' + command, { timeout: 3000 }).toString().trim().split('\n')[0];
      return located && fs.existsSync(located) ? located : null;
    } catch {
      return null;
    }
  };

  const ffmpegPath = resolveBinary(getFfmpegPath(), 'ffmpeg');
  const ffprobePath = resolveBinary(getFfprobePath(), 'ffprobe');
  if (!ffmpegPath) return null;
  if (ffprobePath && path.dirname(ffmpegPath) === path.dirname(ffprobePath)) return path.dirname(ffmpegPath);

  // ffmpeg-static e ffprobe-static são instalados em diretórios diferentes.
  // yt-dlp precisa encontrar os dois no local informado por --ffmpeg-location.
  const binDir = path.join(require('os').tmpdir(), 'tico-ytdlp-bin');
  try {
    fs.mkdirSync(binDir, { recursive: true });
    for (const [name, target] of [['ffmpeg', ffmpegPath], ['ffprobe', ffprobePath]]) {
      if (!target) continue;
      const linkPath = path.join(binDir, name);
      try {
        if (fs.existsSync(linkPath) && fs.realpathSync(linkPath) === fs.realpathSync(target)) continue;
      } catch {}
      try { fs.unlinkSync(linkPath); } catch {}
      fs.symlinkSync(target, linkPath);
    }
    return binDir;
  } catch (error) {
    log.warn('[yt-dlp] Não foi possível preparar ffmpeg/ffprobe juntos:', error.message);
    return path.dirname(ffmpegPath);
  }
}

function getYtDlpArgs() {
  const args = [];
  const ffmpegLocation = getYtDlpFfmpegLocation();
  if (ffmpegLocation) args.push('--ffmpeg-location', ffmpegLocation);
  try {
    const { execSync } = require('child_process');
    const cmd = process.platform === 'win32' ? 'where node' : 'which node';
    const nodeExe = execSync(cmd, { timeout: 3000 }).toString().trim().split('\n')[0].trim();
    if (nodeExe) args.push('--js-runtimes', 'node:' + nodeExe);
  } catch {}
  return args;
}

// Auto-download do binário yt-dlp no Linux/Render se não encontrado
async function ensureYtDlpBinary() {
  const tmpPath = '/tmp/yt-dlp';
  if (fs.existsSync(tmpPath)) {
    try {
      const { execSync } = require('child_process');
      execSync(`${tmpPath} --version`, { timeout: 5000 });
      return tmpPath;
    } catch {
      try { fs.unlinkSync(tmpPath); } catch {}
    }
  }

  log.info('yt-dlp não encontrado — baixando binário do GitHub...');
  try {
    // O endpoint "releases/latest/download" redireciona para um asset versionado.
    // fetch segue redirects automaticamente; https.get não seguia e retornava 302.
    const response = await fetch(
      'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp',
      { redirect: 'follow', signal: AbortSignal.timeout(60000) }
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 1024 * 1024) throw new Error('O arquivo baixado parece incompleto.');
    fs.writeFileSync(tmpPath, bytes, { mode: 0o755 });
    fs.chmodSync(tmpPath, 0o755);
    log.info('✅ yt-dlp baixado em', tmpPath);
    return tmpPath;
  } catch (e) {
    log.warn('Não foi possível baixar yt-dlp:', e.message);
    return null;
  }
}

async function getYtDlpPath() {
  // Valida cache com --version para evitar binário corrompido
  if (_cachedYtDlpPath) {
    try {
      const { execSync } = require('child_process');
      execSync(`"${_cachedYtDlpPath}" --version`, { timeout: 5000 });
      return _cachedYtDlpPath;
    } catch {
      _cachedYtDlpPath = null;
    }
  }

  // Raiz do projeto — este arquivo mora em src/handlers/utilidade/, então
  // são 3 níveis acima até a raiz (D:\Project\Whatsapp ou equivalente em
  // produção). O antigo '../yt-dlp.exe' subia só 1 nível e nunca alcançava
  // esse local, era a causa do "não encontrei a música" mesmo com o
  // binário funcionando manualmente.
  const projectRoot = path.resolve(__dirname, '..', '..', '..');

  // Prioriza a instalação Python isolada preparada no build do Render;
  // ela carrega o plugin PO Token no mesmo ambiente do yt-dlp.
  if (process.platform !== 'win32') {
    const bundledYtDlp = path.join(projectRoot, '.yt-dlp-runtime', 'bin', 'yt-dlp');
    if (fs.existsSync(bundledYtDlp)) {
      try {
        const { execSync } = require('child_process');
        execSync('"' + bundledYtDlp + '" --version', { timeout: 10000 });
        _cachedYtDlpPath = bundledYtDlp;
        return bundledYtDlp;
      } catch (e) {
        log.warn('[yt-dlp] Runtime Python isolado falhou na validação:', e.message);
      }
    }
  }

  // 1) which / where
  try {
    const { execSync } = require('child_process');
    const cmd = process.platform === 'win32' ? 'where yt-dlp' : 'which yt-dlp';
    const p = execSync(cmd, { timeout: 3000 }).toString().trim().split('\n')[0].trim();
    if (p) { _cachedYtDlpPath = p; return p; }
  } catch {}

  // 2) Caminhos candidatos por plataforma
  const candidates = process.platform === 'win32' ? [
    // Raiz do projeto primeiro — é onde o binário standalone normalmente
    // fica (o mesmo que "npm start" já usa como cwd), então também tenta
    // via process.cwd() como reforço, caso o projeto seja movido depois.
    path.join(projectRoot, 'yt-dlp.exe'),
    path.join(process.cwd(), 'yt-dlp.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python312', 'Scripts', 'yt-dlp.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python311', 'Scripts', 'yt-dlp.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python310', 'Scripts', 'yt-dlp.exe'),
    'C:\\Python312\\Scripts\\yt-dlp.exe',
  ] : [
    path.join(process.env.HOME || '', '.local', 'bin', 'yt-dlp'),
    path.join(process.env.HOME || '', '.local', 'bin', 'yt-dlp3'),
    '/usr/local/bin/yt-dlp',
    '/usr/bin/yt-dlp',
    '/home/user/.venv/bin/yt-dlp',
    '/opt/render/.venv/bin/yt-dlp',
    path.join(projectRoot, 'yt-dlp'),
    '/tmp/yt-dlp',
  ];

  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) {
        const { execSync } = require('child_process');
        execSync(`"${c}" --version`, { timeout: 5000 });
        _cachedYtDlpPath = c;
        return c;
      }
    } catch {}
  }

  // 3) Busca com `find` no Linux
  if (process.platform !== 'win32') {
    try {
      const { execSync } = require('child_process');
      const found = execSync('find /usr /opt /home /tmp -name "yt-dlp" -type f 2>/dev/null | head -1', { timeout: 5000 })
        .toString().trim();
      if (found) {
        execSync(`"${found}" --version`, { timeout: 5000 });
        _cachedYtDlpPath = found;
        return found;
      }
    } catch {}
  }

  // 4) python -m yt_dlp como fallback no Linux
  if (process.platform !== 'win32') {
    try {
      const { execSync } = require('child_process');
      execSync('python3 -m yt_dlp --version', { timeout: 5000 });
      const wrapper = '/tmp/yt-dlp-wrapper.sh';
      fs.writeFileSync(wrapper, '#!/bin/sh\nexec python3 -m yt_dlp "$@"\n');
      fs.chmodSync(wrapper, 0o755);
      _cachedYtDlpPath = wrapper;
      return wrapper;
    } catch {}
  }

  // 5) Auto-download .exe no Windows
  if (process.platform === 'win32') {
    const dlPath = path.join(projectRoot, 'yt-dlp.exe');
    if (!fs.existsSync(dlPath)) {
      log.info('yt-dlp não encontrado. Baixando automaticamente...');
      try {
        await new Promise((resolve, reject) => {
          const file = fs.createWriteStream(dlPath);
          require('https').get('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe', { maxHeaderSize: MAX_EXTERNAL_RESPONSE_HEADER_SIZE }, (res) => {
            if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
            res.pipe(file);
            file.on('finish', () => file.close(resolve));
          }).on('error', (err) => { try { fs.unlinkSync(dlPath); } catch {} reject(err); });
        });
        log.info('✅ yt-dlp.exe baixado em', dlPath);
      } catch (e) {
        log.warn('Não foi possível baixar yt-dlp.exe:', e.message);
      }
    }
    if (fs.existsSync(dlPath)) { _cachedYtDlpPath = dlPath; return dlPath; }
  }

  // 6) Auto-download binário Linux (Render)
  if (process.platform !== 'win32') {
    const downloaded = await ensureYtDlpBinary();
    if (downloaded) { _cachedYtDlpPath = downloaded; return downloaded; }
  }

  log.error('yt-dlp não está disponível: instalação, PATH e download automático falharam.');
  return null;
}

function isYouTubeTarget(value) {
  return typeof value === 'string' && (
    /^ytsearch(?:date)?\d*:/i.test(value) ||
    /^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)(?:\/|$)/i.test(value)
  );
}

function isXUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    const hostname = url.hostname.toLowerCase();
    return ['x.com', 'twitter.com'].some(domain =>
      hostname === domain || hostname.endsWith('.' + domain)
    );
  } catch {
    return false;
  }
}

function buildXVideoArgs({ baseArgs = [], cookieFilePath = null, outputPath, link }) {
  if (typeof outputPath !== 'string' || !outputPath.trim()) {
    throw new TypeError('Caminho de saída do X inválido.');
  }
  if (!isXUrl(link)) {
    throw new TypeError('Link do X/Twitter inválido.');
  }

  const args = [
    ...baseArgs,
    '--referer', 'https://x.com/',
    '--user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    // O X frequentemente entrega vídeo e áudio em faixas separadas/HLS.
    '-f', 'bv*+ba/b',
    '--merge-output-format', 'mp4',
  ];
  if (cookieFilePath) args.push('--cookies', cookieFilePath);
  args.push('-o', outputPath, link);
  return args;
}

const SPLAY_PLATFORM_DOMAINS = Object.freeze([
  { platform: 'tiktok', domains: ['tiktok.com'] },
  { platform: 'instagram', domains: ['instagram.com'] },
  { platform: 'youtube', domains: ['youtube.com', 'youtu.be'] },
  { platform: 'facebook', domains: ['facebook.com', 'fb.watch'] },
  { platform: 'x', domains: ['x.com', 'twitter.com'] },
]);

function getSplayPlatform(input) {
  try {
    let value = String(input || '').trim();
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = 'https://' + value;
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const host = url.hostname.toLowerCase();
    return SPLAY_PLATFORM_DOMAINS.find(({ domains }) =>
      domains.some(domain => host === domain || host.endsWith('.' + domain))
    )?.platform || null;
  } catch {
    return null;
  }
}

function buildSplayVideoArgs({ baseArgs = [], cookieFilePath = null, outputPath, link }) {
  if (typeof outputPath !== 'string' || !outputPath.trim()) {
    throw new TypeError('Caminho de saída do vídeo inválido.');
  }
  const platform = getSplayPlatform(link);
  if (!platform) throw new TypeError('Link de vídeo não suportado pelo /splay.');

  const args = [
    ...baseArgs,
    '--no-playlist',
    '--no-warnings',
    '--no-progress',
    '--socket-timeout', '15',
    '--retries', '1',
    '--fragment-retries', '1',
    '--max-filesize', '80m',
    '--match-filter', 'duration <= ' + VIDEO_INPUT_MAX_SECONDS,
  ];

  if (platform === 'tiktok') {
    args.push('--referer', 'https://www.tiktok.com/');
    if (cookieFilePath) args.push('--cookies', cookieFilePath);
  } else if (platform === 'instagram') {
    args.push('--referer', 'https://www.instagram.com/');
    if (cookieFilePath) args.push('--cookies', cookieFilePath);
  } else if (platform === 'youtube') {
    if (cookieFilePath) args.push('--cookies', cookieFilePath);
  } else if (platform === 'facebook') {
    args.push('--referer', 'https://www.facebook.com/');
  }

  if (platform === 'x') {
    return buildXVideoArgs({ baseArgs: args, cookieFilePath, outputPath, link });
  }

  args.push(
    '-f', 'bv*+ba/b',
    '--merge-output-format', 'mp4',
    '--print-json',
    '-o', outputPath,
    link,
  );
  return args;
}



async function ytDlp(ytdlp, args, timeout = 120000, options = {}) {
  if (!ytdlp) {
    log.warn('yt-dlp err: executável não encontrado; verifique o log de build do Render e a instalação do yt-dlp.');
    return Promise.resolve({ ok: false, stdout: '', stderr: 'yt-dlp executable not found' });
  }
  const { execFile } = require('child_process');
  const commandArgs = args.some(isYouTubeTarget)
    ? [...getYtDlpYouTubeArgs(), ...args]
    : args;

  const execute = () => new Promise((resolve) => {
    execFile(ytdlp, commandArgs, { timeout, maxBuffer: 1024 * 1024 * 50 }, (err, stdout, stderr) => {
      const output = typeof stdout === 'string' ? stdout : '';
      const errors = typeof stderr === 'string' ? stderr : '';
      if (err) {
        const diagnostic = errors.trim() || output.trim() || err.message || 'yt-dlp encerrou sem informar a causa.';
        const exitInfo = [
          err.code !== undefined ? 'code=' + err.code : null,
          err.signal ? 'signal=' + err.signal : null,
          err.killed ? 'killed=true' : null,
        ].filter(Boolean).join(' ');
        log.warn('[yt-dlp] Falha', exitInfo, diagnostic.slice(-1800));
        resolve({
          ok: false,
          stdout: output,
          stderr: errors.trim() || diagnostic,
          errorCode: err.code ?? null,
          signal: err.signal ?? null,
          killed: Boolean(err.killed),
        });
      } else {
        resolve({ ok: true, stdout: output, stderr: '' });
      }
    });
  });

  const isYoutubeRequest = commandArgs.some(isYouTubeTarget);
  if (!isYoutubeRequest) return execute();

  // A assinatura VIP coloca o pedido à frente dos pedidos Básicos que ainda
  // aguardam na fila. A tarefa em andamento e os limites do YouTube não mudam.
  const isVip = options.priority === 'vip' ||
    (options.priority !== 'normal' && options.groupId
      ? await isVipGroupActive(options.groupId)
      : false);
  return enqueueYoutubeRequest(execute, { priority: isVip ? 'vip' : 'normal' });
}

function ffmpeg(bin, args, timeout = 120000) {
  const { execFile } = require('child_process');
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 1024 * 1024 * 50 }, (err, _stdout, stderr) => {
      if (err) {
        log.warn('ffmpeg err:', stderr?.slice(-400) || err.message);
        resolve(false);
      } else {
        resolve(true);
      }
    });
  });
}

function normalizeYoutubeCookies(raw) {
  const content = String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!content) throw new Error('arquivo vazio');

  const lines = content.split('\n');
  const header = lines.find(line => line.trim());
  if (!/^#\s*(?:Netscape HTTP Cookie File|HTTP Cookie File)\b/i.test(header || '')) {
    throw new Error('formato inválido; esperado Netscape/HTTP Cookie File');
  }

  const rows = lines.filter(line => line.trim() && (!line.startsWith('#') || line.startsWith('#HttpOnly_')));
  const validYoutubeRow = rows.some(line => {
    const fields = line.split('\t');
    const domain = (fields[0] || '').replace(/^#HttpOnly_/i, '').replace(/^\./, '').toLowerCase();
    return fields.length === 7 && fields[5] && fields[6] &&
      (domain === 'youtube.com' || domain.endsWith('.youtube.com'));
  });
  if (!validYoutubeRow) throw new Error('nenhum cookie válido do domínio youtube.com');
  return content + '\n';
}

function normalizeTikTokCookies(raw) {
  let content = String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!content) throw new Error('arquivo vazio');

  if (/^base64:/i.test(content)) {
    const encoded = content.slice(content.indexOf(':') + 1).replace(/\s/g, '');
    if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
      throw new Error('conteúdo base64 inválido');
    }
    content = Buffer.from(encoded, 'base64').toString('utf8')
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
      .trim();
  }

  if (/^[\[{]/.test(content)) {
    let parsed;
    try { parsed = JSON.parse(content); } catch {
      throw new Error('JSON de cookies inválido');
    }
    const cookies = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.cookies) ? parsed.cookies
        : Array.isArray(parsed?.Cookies) ? parsed.Cookies : null;
    if (!cookies) throw new Error('JSON precisa conter uma lista de cookies');

    const rows = [];
    for (const cookie of cookies) {
      if (!cookie || typeof cookie !== 'object') continue;
      const rawDomain = String(cookie.domain || cookie.host || '').trim();
      const name = String(cookie.name || '');
      const value = String(cookie.value ?? '');
      if (!rawDomain || !name || /[\t\r\n]/.test(name + value)) continue;

      const includeSubdomains = rawDomain.startsWith('.') ||
        cookie.hostOnly === false || cookie.includeSubdomains === true;
      const domain = rawDomain.replace(/^\./, '').toLowerCase();
      const domainField = (includeSubdomains ? '.' : '') + domain;
      const isTiktokDomain = /(^|\.)(?:tiktok(?:cdn|v)?\.com|byteoversea\.com|ibytedtos\.com|musical\.ly)$/.test(domain);
      if (!isTiktokDomain) continue;

      const cookiePath = String(cookie.path || '/').replace(/[\t\r\n]/g, '') || '/';
      const secure = cookie.secure === true ? 'TRUE' : 'FALSE';
      let expires = 0;
      if (cookie.session !== true) {
        const rawExpires = cookie.expirationDate ?? cookie.expires ?? cookie.expiration ?? cookie.expiry;
        const parsedExpires = Number(rawExpires);
        if (Number.isFinite(parsedExpires) && parsedExpires > 0) {
          expires = Math.floor(parsedExpires > 1e12 ? parsedExpires / 1000 : parsedExpires);
        }
      }
      const httpOnly = cookie.httpOnly === true || cookie.http_only === true;
      const finalDomain = httpOnly ? '#HttpOnly_' + domainField : domainField;
      rows.push([finalDomain, includeSubdomains ? 'TRUE' : 'FALSE', cookiePath, secure, String(expires), name, value].join('\t'));
    }
    if (!rows.length) throw new Error('JSON não contém cookies válidos do TikTok');
    content = '# Netscape HTTP Cookie File\n' + rows.join('\n');
  }

  const lines = content.split('\n');
  const header = lines.find(line => line.trim());
  if (!/^#\s*(?:Netscape HTTP Cookie File|HTTP Cookie File)\b/i.test(header || '')) {
    throw new Error('formato inválido; esperado Netscape ou JSON exportado');
  }

  const rows = lines.filter(line => line.trim() && (!line.startsWith('#') || line.startsWith('#HttpOnly_')));
  const validTikTokRow = rows.some(line => {
    const fields = line.split('\t');
    const domain = (fields[0] || '').replace(/^#HttpOnly_/i, '').replace(/^\./, '').toLowerCase();
    const isTiktokDomain = /(^|\.)(?:tiktok(?:cdn|v)?\.com|byteoversea\.com|ibytedtos\.com|musical\.ly)$/.test(domain);
    return fields.length === 7 && /^(?:TRUE|FALSE)$/i.test(fields[1]) &&
      /^(?:TRUE|FALSE)$/i.test(fields[3]) && /^\d+$/.test(fields[4]) &&
      fields[5] && fields[6] && isTiktokDomain;
  });
  if (!validTikTokRow) throw new Error('nenhum cookie Netscape válido do domínio TikTok');
  return content + '\n';
}

function createTikTokCookieContext(id) {
  let cookieFilePath = null;
  let cookieTempFile = null;
  const tiktokCookiesEnv = process.env.TIKTOK_COOKIES;

  if (tiktokCookiesEnv?.trim()) {
    try {
      const normalizedCookies = normalizeTikTokCookies(tiktokCookiesEnv);
      cookieTempFile = tmpPath(id, '_tiktok_cookies.txt');
      fs.writeFileSync(cookieTempFile, normalizedCookies, { encoding: 'utf8', mode: 0o600 });
      cookieFilePath = cookieTempFile;
      log.info('✅ TIKTOK_COOKIES válido (' + Buffer.byteLength(normalizedCookies) + ' bytes)');
    } catch (error) {
      log.warn('[yt-dlp] TIKTOK_COOKIES inválido:', error.message);
    }
  }

  if (!cookieFilePath) {
    const local = path.join(__dirname, '../../tiktok_cookies.txt');
    if (fs.existsSync(local)) {
      try {
        const normalizedCookies = normalizeTikTokCookies(fs.readFileSync(local, 'utf8'));
        cookieTempFile = tmpPath(id, '_tiktok_cookies.txt');
        fs.writeFileSync(cookieTempFile, normalizedCookies, { encoding: 'utf8', mode: 0o600 });
        cookieFilePath = cookieTempFile;
        log.info('✅ Usando cookies locais do TikTok');
      } catch (error) {
        log.warn('[yt-dlp] tiktok_cookies.txt inválido:', error.message);
      }
    } else if (!tiktokCookiesEnv?.trim()) {
      log.warn('⚠️ Sem cookies TikTok — pode falhar');
    }
  }

  return {
    cookieFilePath,
    cleanup() {
      if (cookieTempFile) safeDel(cookieTempFile);
    },
  };
}

function normalizeInstagramCookies(raw) {
  let content = String(raw || '').trim();
  if (content.charCodeAt(0) === 0xFEFF) content = content.slice(1);
  content = content.split(String.fromCharCode(13)).join('');
  if (!content) throw new Error('arquivo vazio');
  const lines = content.split(String.fromCharCode(10));
  const header = lines.find(line => line.trim());
  if (!(header || '').startsWith('# Netscape HTTP Cookie File') && !(header || '').startsWith('# HTTP Cookie File')) {
    throw new Error('formato inválido; esperado Netscape HTTP Cookie File');
  }
  const validRow = lines.some(line => {
    if (!line.trim() || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) return false;
    const fields = line.split(String.fromCharCode(9));
    const domain = (fields[0] || '').replace('#HttpOnly_', '').replace(/^\\./, '').toLowerCase();
    return fields.length === 7 && fields[5] && fields[6] &&
      (domain === 'instagram.com' || domain.endsWith('.instagram.com') ||
       domain === 'cdninstagram.com' || domain.endsWith('.cdninstagram.com') ||
       domain === 'facebook.com' || domain.endsWith('.facebook.com'));
  });
  if (!validRow) throw new Error('nenhum cookie válido dos domínios Instagram/Meta');
  return content + String.fromCharCode(10);
}
function createInstagramCookieContext(id) {
  let cookieFilePath = null;
  let cookieTempFile = null;
  const envCookies = process.env.INSTAGRAM_COOKIES;

  const candidates = [
    { value: envCookies, label: 'INSTAGRAM_COOKIES' },
    ...(!envCookies?.trim() ? [
      { value: (() => {
        const local = path.join(__dirname, '../../instagram_cookies.txt');
        return fs.existsSync(local) ? fs.readFileSync(local, 'utf8') : '';
      })(), label: 'instagram_cookies.txt' },
    ] : []),
  ];

  for (const candidate of candidates) {
    if (!candidate.value?.trim()) continue;
    try {
      const normalized = normalizeInstagramCookies(candidate.value);
      cookieTempFile = tmpPath(id, '_instagram_cookies.txt');
      fs.writeFileSync(cookieTempFile, normalized, { encoding: 'utf8', mode: 0o600 });
      cookieFilePath = cookieTempFile;
      log.info('🍪 Cookies do Instagram válidos (' + Buffer.byteLength(normalized) + ' bytes)');
      break;
    } catch (error) {
      log.warn('[yt-dlp] ' + candidate.label + ' inválido:', error.message);
    }
  }

  if (!cookieFilePath) log.warn('⚠️ Sem cookies do Instagram; publicações que exigem login podem falhar.');
  return {
    cookieFilePath,
    cleanup() { if (cookieTempFile) safeDel(cookieTempFile); },
  };
}

function isXCookieDomain(value) {
  const domain = String(value || '')
    .replace(/^#HttpOnly_/i, '')
    .replace(/^\./, '')
    .toLowerCase();
  return ['x.com', 'twitter.com', 'twimg.com', 't.co'].some(base =>
    domain === base || domain.endsWith('.' + base)
  );
}

function normalizeXCookies(raw) {
  let content = String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!content) throw new Error('arquivo vazio');

  if (/^base64:/i.test(content)) {
    const encoded = content.slice(content.indexOf(':') + 1).replace(/\s/g, '');
    if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
      throw new Error('conteúdo base64 inválido');
    }
    content = Buffer.from(encoded, 'base64').toString('utf8')
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
      .trim();
  }

  if (/^[\[{]/.test(content)) {
    let parsed;
    try { parsed = JSON.parse(content); } catch {
      throw new Error('JSON de cookies inválido');
    }
    const cookies = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.cookies) ? parsed.cookies
        : Array.isArray(parsed?.Cookies) ? parsed.Cookies : null;
    if (!cookies) throw new Error('JSON precisa conter uma lista de cookies');

    const rows = [];
    for (const cookie of cookies) {
      if (!cookie || typeof cookie !== 'object') continue;
      const rawDomain = String(cookie.domain || cookie.host || '').trim();
      const name = String(cookie.name || '');
      const value = String(cookie.value ?? '');
      if (!rawDomain || !name || /[\t\r\n]/.test(name + value) || !isXCookieDomain(rawDomain)) continue;

      const includeSubdomains = rawDomain.startsWith('.') ||
        cookie.hostOnly === false || cookie.includeSubdomains === true;
      const domain = rawDomain.replace(/^\./, '').replace(/^#HttpOnly_/i, '').toLowerCase();
      const domainField = (includeSubdomains ? '.' : '') + domain;
      const cookiePath = String(cookie.path || '/').replace(/[\t\r\n]/g, '') || '/';
      const secure = cookie.secure === true ? 'TRUE' : 'FALSE';
      let expires = 0;
      if (cookie.session !== true) {
        const rawExpires = cookie.expirationDate ?? cookie.expires ?? cookie.expiration ?? cookie.expiry;
        const parsedExpires = Number(rawExpires);
        if (Number.isFinite(parsedExpires) && parsedExpires > 0) {
          expires = Math.floor(parsedExpires > 1e12 ? parsedExpires / 1000 : parsedExpires);
        }
      }
      const httpOnly = cookie.httpOnly === true || cookie.http_only === true;
      const finalDomain = httpOnly ? '#HttpOnly_' + domainField : domainField;
      rows.push([finalDomain, includeSubdomains ? 'TRUE' : 'FALSE', cookiePath, secure, String(expires), name, value].join('\t'));
    }

    const hasXSession = rows.some(line => {
      const domain = line.split('\t')[0].replace(/^#HttpOnly_/i, '').replace(/^\./, '').toLowerCase();
      return domain === 'x.com' || domain.endsWith('.x.com') ||
        domain === 'twitter.com' || domain.endsWith('.twitter.com');
    });
    if (!hasXSession) throw new Error('JSON não contém cookies válidos de x.com/twitter.com');
    content = '# Netscape HTTP Cookie File\n' + rows.join('\n');
  }

  const lines = content.split('\n');
  const headerIndex = lines.findIndex(line => line.trim());
  const header = lines[headerIndex] || '';
  if (!/^#\s*(?:Netscape HTTP Cookie File|HTTP Cookie File)\b/i.test(header)) {
    throw new Error('formato inválido; esperado Netscape HTTP Cookie File');
  }

  const rows = lines.slice(headerIndex + 1).filter(line => {
    if (!line.trim() || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) return false;
    const fields = line.split('\t');
    return fields.length === 7 &&
      /^(?:TRUE|FALSE)$/i.test(fields[1]) &&
      /^(?:TRUE|FALSE)$/i.test(fields[3]) &&
      /^\d+$/.test(fields[4]) &&
      fields[5] && fields[6] && isXCookieDomain(fields[0]);
  });
  const hasXSession = rows.some(line => {
    const domain = line.split('\t')[0].replace(/^#HttpOnly_/i, '').replace(/^\./, '').toLowerCase();
    return domain === 'x.com' || domain.endsWith('.x.com') ||
      domain === 'twitter.com' || domain.endsWith('.twitter.com');
  });
  if (!hasXSession) throw new Error('nenhum cookie válido dos domínios x.com/twitter.com');
  return [header, ...rows].join('\n') + '\n';
}

function createXCookieContext(id) {
  let cookieFilePath = null;
  let cookieTempFile = null;
  const candidates = [
    { value: process.env.X_COOKIES, label: 'X_COOKIES' },
    { value: process.env.TWITTER_COOKIES, label: 'TWITTER_COOKIES' },
    ...['x_cookies.txt', 'twitter_cookies.txt'].map(filename => {
      const local = path.join(__dirname, '../../', filename);
      return {
        value: fs.existsSync(local) ? fs.readFileSync(local, 'utf8') : '',
        label: filename,
      };
    }),
  ];

  for (const candidate of candidates) {
    if (!candidate.value?.trim()) continue;
    try {
      const normalized = normalizeXCookies(candidate.value);
      cookieTempFile = tmpPath(id, '_x_cookies.txt');
      fs.writeFileSync(cookieTempFile, normalized, { encoding: 'utf8', mode: 0o600 });
      cookieFilePath = cookieTempFile;
      log.info('🍪 Cookies do X/Twitter válidos (' + Buffer.byteLength(normalized) + ' bytes)');
      break;
    } catch (error) {
      log.warn('[yt-dlp] ' + candidate.label + ' inválido:', error.message);
    }
  }

  if (!cookieFilePath) log.info('ℹ️ Sem cookies do X; publicações públicas continuam a ser tentadas sem sessão.');
  return {
    cookieFilePath,
    cleanup() { if (cookieTempFile) safeDel(cookieTempFile); },
  };
}

function createYoutubeCookieContext(id) {
  let cookieFilePath = null;
  let cookieTempFile = null;
  const youtubeCookiesEnv = process.env.YOUTUBE_COOKIES;

  if (youtubeCookiesEnv?.trim()) {
    cookieTempFile = tmpPath(id, '_youtube_cookies.txt');
    try {
      const normalizedCookies = normalizeYoutubeCookies(youtubeCookiesEnv);
      fs.writeFileSync(cookieTempFile, normalizedCookies, { encoding: 'utf8', mode: 0o600 });
      cookieFilePath = cookieTempFile;
      log.info('✅ YOUTUBE_COOKIES em formato Netscape reconhecido (' + Buffer.byteLength(normalizedCookies) + ' bytes); a sessão ainda não foi autenticada.');
    } catch (error) {
      safeDel(cookieTempFile);
      cookieTempFile = null;
      log.warn('[yt-dlp] YOUTUBE_COOKIES inválido:', error.message);
    }
  } else {
    const local = path.join(__dirname, '../../youtube_cookies.txt');
    if (fs.existsSync(local)) {
      try {
        normalizeYoutubeCookies(fs.readFileSync(local, 'utf8'));
        cookieFilePath = local;
        log.info('✅ Usando cookies locais do YouTube');
      } catch (error) {
        log.warn('[yt-dlp] youtube_cookies.txt inválido:', error.message);
      }
    } else {
      log.warn('⚠️ Sem cookies do YouTube — pode falhar com autenticação');
    }
  }

  return {
    cookieArgs: cookieFilePath ? ['--cookies', cookieFilePath] : [],
    cleanup() {
      if (cookieTempFile) safeDel(cookieTempFile);
    },
  };
}

function argsWithoutYoutubeCookies(args) {
  const result = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--cookies') { i++; continue; }
    result.push(args[i]);
  }
  return result;
}

function parseYtDlpJson(stdout) {
  const lines = String(stdout || '').split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(lines[i]);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return null;
}

function getMusicNotFoundMessage(nome) {
  const titulo = String(nome || '').trim();
  return [
    '\u{1F50E} *N\u00c3O ENCONTREI ESSA M\u00daSICA*',
    'N\u00e3o localizei um \u00e1udio correspondente a *"' + titulo + '"*.',
    '',
    'Experimente pesquisar pelo t\u00edtulo junto com o nome do artista. Assim, o Tico consegue encontrar a faixa certa!',
  ].join(String.fromCharCode(10));
}

function getYtDlpUserError(stderr, fallback, { cookiesProvided = false, retriedWithoutCookies = false } = {}) {
  const message = String(stderr || '');
  if (/sign in to confirm|login_required|confirm you.re not a bot/i.test(message)) {
    if (retriedWithoutCookies) {
      return '❌ *YOUTUBE TEMPORARIAMENTE INDISPONÍVEL*\nNão consegui acessar esta música agora. Aguarde um pouco e tente novamente ou pesquise outra faixa.';
    }
    if (cookiesProvided) {
      return '⚠️ *SESSÃO DO YOUTUBE RECUSADA*\nO servidor não validou YOUTUBE_COOKIES. Atualize com uma exportação recente de cookies no formato Netscape.';
    }
    return '⚠️ *O YOUTUBE EXIGE AUTENTICAÇÃO*\nYOUTUBE_COOKIES não está configurado no ambiente do bot. Configure cookies recentes no formato Netscape.';
  }
  if (/HTTP Error 429|too many requests|this content isn.t available, try again later/i.test(message)) {
    return '⏳ *LIMITE DE BUSCAS ATINGIDO*\nO YouTube limitou temporariamente as solicitações do servidor. Aguarde cerca de 1 minuto antes de tentar novamente.';
  }
  if (/po.?token|bot.?guard|HTTP Error 403|forbidden/i.test(message)) {
    return '❌ *O YOUTUBE BLOQUEOU O ACESSO AO ÁUDIO*\nPode ser uma restrição temporária do serviço ou da sessão utilizada pelo Tico.';
  }
  return fallback;
}

// Lê metadados via yt-dlp (não bloqueia o fluxo principal)
async function fetchMeta(ytdlp, link, extraArgs = [], options = {}) {
  const args = [...getYtDlpArgs(), '--no-playlist', '--skip-download', '--print-json', '-o', 'dummy', ...extraArgs, link];
  const { ok, stdout } = await ytDlp(ytdlp, args, 15000, options);
  if (!ok || !stdout) return null;
  try { return JSON.parse(stdout.trim()); } catch { return null; }
}

function buildTikTokVideoArgs({ baseArgs = [], cookieFilePath = null, outputPath, link }) {
  if (typeof outputPath !== 'string' || !outputPath.trim()) {
    throw new TypeError('Caminho de saída do TikTok inválido.');
  }
  if (typeof link !== 'string' || !/^https?:\/\//i.test(link)) {
    throw new TypeError('Link do TikTok inválido.');
  }

  const args = [
    ...baseArgs,
    '--no-playlist',
    // --print-json simula por padrão; --no-simulate mantém o download real.
    '--no-simulate',
    '--print-json',
    '-f', 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best',
    '--merge-output-format', 'mp4',
    '--user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36',
    '--referer', 'https://www.tiktok.com/',
  ];

  if (cookieFilePath) args.push('--cookies', cookieFilePath);
  args.push('-o', outputPath, link);
  return args;
}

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

function formatMeta(meta, sourceLink = '') {
  if (!meta) return '';
  const parts = [
    '📥 *DOWNLOAD CONCLUÍDO*',
    '📍 *Plataforma:* ' + detectarPlataforma(sourceLink),
  ];
  if (meta.title)      parts.push(`📌 *Título:* ${meta.title}`);
  if (meta.uploader || meta.channel) parts.push(`👤 *Canal:* ${meta.uploader || meta.channel}`);
  if (meta.duration)   parts.push(`⏱️ *Duração:* ${Math.floor(meta.duration/60)}:${String(meta.duration%60).padStart(2,'0')}`);
  if (meta.view_count) parts.push(`👁️ *Visualizações:* ${Number(meta.view_count).toLocaleString('pt-BR')}`);
  return parts.join('\n') + '\n\n';
}

const SIZE_LIMIT = 64 * 1024 * 1024;

const MOLDURA_DOWNLOAD_SUPERIOR = '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓';
const MOLDURA_DOWNLOAD_INFERIOR = '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛';
const SEPARADOR_DOWNLOAD = '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━';

function formatarMensagemDownloadCompacta(texto) {
  const linhas = String(texto ?? '').replace(/\r/gu, '').split('\n');
  const indiceTitulo = linhas.findIndex(linha => linha.trim());
  if (indiceTitulo < 0) return '';

  const titulo = linhas[indiceTitulo].trim().replace(/\*/gu, '').replace(/\s+/gu, ' ');
  const corpo = linhas.slice(indiceTitulo + 1).map(linha => {
    const valor = linha.trim();
    return valor ? (valor.startsWith('┋') ? valor : '┋• ' + valor) : '┋';
  });
  while (corpo.length && corpo[0] === '┋') corpo.shift();
  while (corpo.length && corpo[corpo.length - 1] === '┋') corpo.pop();

  return [
    MOLDURA_DOWNLOAD_SUPERIOR,
    '┋✦ ' + titulo + ' ✦',
    MOLDURA_DOWNLOAD_INFERIOR,
    ...corpo,
    SEPARADOR_DOWNLOAD,
  ].join('\n');
}

function formatarMensagemAudioCompacta(texto) {
  return compactarCabecalhoCartaoTico(formatarMensagemDownloadCompacta(texto));
}

function buildPlayMp4Caption(meta, pending, fileSizeBytes) {
  const titulo = meta?.title || pending?.titulo || pending?.nome || '—';
  const autor = meta?.uploader || meta?.channel || meta?.artist || null;
  const album = meta?.album || null;
  const durSec = meta?.duration || 0;
  const durStr = durSec ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : null;
  const views = meta?.view_count ? Number(meta.view_count).toLocaleString('pt-BR') : null;
  const likes = meta?.like_count ? Number(meta.like_count).toLocaleString('pt-BR') : null;
  const comments = meta?.comment_count ? Number(meta.comment_count).toLocaleString('pt-BR') : null;
  const width = meta?.width && meta?.height ? `${meta.width}x${meta.height}` : null;
  const fps = meta?.fps ? `${meta.fps} fps` : null;
  const fileSize = fileSizeBytes ? `${(fileSizeBytes / 1024 / 1024).toFixed(1)} MB` : null;
  const tags = meta?.tags?.length ? meta.tags.slice(0, 5).map(tag => `#${tag}`).join(' ') : null;
  const uploadDate = meta?.upload_date
    ? `${meta.upload_date.slice(6, 8)}/${meta.upload_date.slice(4, 6)}/${meta.upload_date.slice(0, 4)}`
    : null;
  const videoUrl = meta?.webpage_url || null;

  let caption = '🎬 *VÍDEO PRONTO*\n\n📍 *Plataforma:* YouTube\n';
  caption += `🎵 *Título:* ${titulo}\n`;
  if (autor) caption += `👤 *Artista/Canal:* ${autor}\n`;
  if (album) caption += `💿 *Álbum:* ${album}\n`;
  if (durStr) caption += `⏱️ *Duração:* ${durStr}\n`;
  if (uploadDate) caption += `📅 *Postado em:* ${uploadDate}\n`;
  if (width) caption += `🎞️ *Resolução:* ${width}\n`;
  if (fps) caption += `⚡ *FPS:* ${fps}\n`;
  if (fileSize) caption += `💾 *Tamanho:* ${fileSize}\n`;
  if (views || likes || comments) caption += `\n`;
  if (views) caption += `👁️ *Views:* ${views}\n`;
  if (likes) caption += `❤️ *Curtidas:* ${likes}\n`;
  if (comments) caption += `💬 *Comentários:* ${comments}\n`;
  if (tags) caption += `\n🏷️ *Tags:* ${tags}\n`;
  if (videoUrl) caption += `\n🔗 ${videoUrl}`;

  return compactarCabecalhoCartaoTico(formatarMensagemDownloadCompacta(caption));
}

// tmpPath/safeDel ficam definidos uma única vez, mais abaixo no arquivo
// (perto de limparTmpAntigos), usando a subpasta dedicada piroquinhas-tmp/.

// ─── Caption builder genérico ────────────────────────────────────────────────
function detectarPlataforma(sourceLink = '') {
  if (/tiktok/i.test(sourceLink))                  return '🎵 TikTok';
  if (/instagram/i.test(sourceLink))               return '📸 Instagram';
  if (/youtube\.com|youtu\.be/i.test(sourceLink))  return '▶️ YouTube';
  if (/twitter\.com|x\.com/i.test(sourceLink))     return '🐦 Twitter/X';
  if (/pinterest|pin\.it/i.test(sourceLink))       return '📌 Pinterest';
  if (/facebook|fb\.com/i.test(sourceLink))        return '📘 Facebook';
  if (/soundcloud/i.test(sourceLink))              return '🔊 SoundCloud';
  if (/spotify/i.test(sourceLink))                 return '🎧 Spotify';
  return '🌐 Web';
}

function buildCaption(meta, { fileSizeBytes, sourceLink, header, title = 'DOWNLOAD CONCLUÍDO', extraLines = [], fallbackTitulo } = {}) {
  const titulo     = meta?.title || fallbackTitulo || meta?.description?.slice(0, 100) || '—';
  const autor      = meta?.uploader || meta?.channel || meta?.artist || meta?.creator || meta?.uploader_id || null;
  const album      = meta?.album || null;
  const durSec     = meta?.duration || 0;
  const durStr     = durSec ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : null;
  const views      = meta?.view_count    ? Number(meta.view_count).toLocaleString('pt-BR')    : null;
  const likes      = meta?.like_count    ? Number(meta.like_count).toLocaleString('pt-BR')    : null;
  const comments   = meta?.comment_count ? Number(meta.comment_count).toLocaleString('pt-BR') : null;
  const shares     = meta?.repost_count  ? Number(meta.repost_count).toLocaleString('pt-BR')  : null;
  const width      = meta?.width && meta?.height ? `${meta.width}x${meta.height}` : null;
  const fps        = meta?.fps           ? `${meta.fps} fps`                                  : null;
  const fileSize   = fileSizeBytes       ? `${(fileSizeBytes / 1024 / 1024).toFixed(1)} MB`   : null;
  const tags       = meta?.tags?.length  ? meta.tags.slice(0, 5).map(t => `#${t}`).join(' ') : null;
  const uploadDate = meta?.upload_date
    ? `${meta.upload_date.slice(6,8)}/${meta.upload_date.slice(4,6)}/${meta.upload_date.slice(0,4)}`
    : null;
  const videoUrl = meta?.webpage_url || sourceLink || null;
  const platform = detectarPlataforma(sourceLink);

  let txt = `📥 *${title}*\n\n📍 *Plataforma:* ${String(header || platform).replace(/\*/g, '').trim()}\n`;
  for (const linha of extraLines) txt += `${linha}\n`;
  txt += `📌 *Título:* ${titulo}\n`;
  if (autor)      txt += `👤 *Canal/Autor:* ${autor}\n`;
  if (album)      txt += `💿 *Álbum:* ${album}\n`;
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
  if (videoUrl) txt += `\n🔗 ${videoUrl}`;
  return txt;
}

const buildVideoCaption  = (meta, fileSizeBytes, sourceLink) =>
  buildCaption(meta, { fileSizeBytes, sourceLink, title: 'DOWNLOAD CONCLUÍDO' });

const buildRecCaption    = (meta, fileSizeBytes, sourceLink) =>
  buildCaption(meta, { fileSizeBytes, sourceLink, title: 'RECORTE PRONTO', extraLines: ['✂️ *Trecho enviado:* primeiros 10 segundos', ''] });

const buildTiktokCaption = (meta, fileSizeBytes, sourceLink) =>
  formatarMensagemDownloadCompacta(buildCaption(meta, { fileSizeBytes, sourceLink, header: '🎵 TikTok', title: 'PUBLICAÇÃO DO TIKTOK BAIXADA' }));

const buildAudioCaption  = (meta, fileSizeBytes, sourceLink) =>
  buildCaption(meta, { fileSizeBytes, sourceLink, title: 'ÁUDIO EXTRAÍDO', extraLines: ['🎚️ *Formato:* MP3', '🎧 *Qualidade:* 192 kbps'] });

const buildMp4Caption    = (meta, pending, fileSizeBytes) =>
  buildCaption(meta, {
    fileSizeBytes,
    sourceLink: meta?.webpage_url,
    header: '▶️ YouTube',
    title: 'VÍDEO DA MÚSICA PRONTO',
    fallbackTitulo: pending?.titulo || pending?.nome,
  });

const buildPinterestCaption = (meta, fileSizeBytes, sourceLink) =>
  buildCaption(meta, { fileSizeBytes, sourceLink, header: '📌 Pinterest', title: 'PIN BAIXADO' });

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
      || require('./pinterest-search').handlePinterestImageSearch;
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
  const projectRoot = path.resolve(__dirname, '..', '..', '..');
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
// ──────────────────────────────────────────────────────────────────────────────

// Extrai o áudio de um vídeo citado no comando /audio.
function unwrapQuotedMessage(message) {
  let current = message;
  for (let i = 0; i < 6 && current; i++) {
    if (current.ephemeralMessage?.message) current = current.ephemeralMessage.message;
    else if (current.viewOnceMessage?.message) current = current.viewOnceMessage.message;
    else if (current.viewOnceMessageV2?.message) current = current.viewOnceMessageV2.message;
    else if (current.viewOnceMessageV2Extension?.message) current = current.viewOnceMessageV2Extension.message;
    else if (current.documentWithCaptionMessage?.message) current = current.documentWithCaptionMessage.message;
    else break;
  }
  return current;
}

function getQuotedStickerContext(msg, jid) {
  const content = unwrapQuotedMessage(msg?.message);
  const contextInfo =
    content?.extendedTextMessage?.contextInfo ||
    content?.imageMessage?.contextInfo ||
    content?.videoMessage?.contextInfo ||
    content?.audioMessage?.contextInfo ||
    content?.documentMessage?.contextInfo ||
    content?.stickerMessage?.contextInfo;
  const quotedMessage = contextInfo?.quotedMessage;
  if (!quotedMessage) return null;

  const quotedContent = unwrapQuotedMessage(quotedMessage);
  const stickerMessage = quotedContent?.stickerMessage;
  if (!stickerMessage) return null;

  const stanzaId = contextInfo.stanzaId;
  const key = stanzaId ? {
    remoteJid: msg?.key?.remoteJid || jid,
    id: stanzaId,
    fromMe: Boolean(contextInfo.fromMe),
    ...(contextInfo.participant ? { participant: contextInfo.participant } : {}),
  } : null;

  return {
    key,
    message: quotedContent,
    audioMessage: stickerMessage.audioMessage || null,
  };
}

function getQuotedVideoContext(msg, jid) {
  const content = unwrapQuotedMessage(msg?.message);
  const contextInfo =
    content?.extendedTextMessage?.contextInfo ||
    content?.imageMessage?.contextInfo ||
    content?.videoMessage?.contextInfo ||
    content?.documentMessage?.contextInfo;
  const quotedMessage = contextInfo?.quotedMessage;
  if (!quotedMessage) return null;

  const quotedContent = unwrapQuotedMessage(quotedMessage);
  const isVideo = Boolean(
    quotedContent?.videoMessage ||
    String(quotedContent?.documentMessage?.mimetype || '').toLowerCase().startsWith('video/')
  );
  if (!isVideo) return null;

  const stanzaId = contextInfo.stanzaId;
  const key = stanzaId ? {
    remoteJid: msg?.key?.remoteJid || jid,
    id: stanzaId,
    fromMe: Boolean(contextInfo.fromMe),
    ...(contextInfo.participant ? { participant: contextInfo.participant } : {}),
  } : null;

  return { key, message: quotedContent };
}

async function handleQuotedStickerAudio(sock, msg, jid, quotedSticker, comandoAudio = '/audio') {
  const formatarMensagemDownloadCompacta = formatarMensagemAudioCompacta;
  const { randomUUID } = require('crypto');
  const id = randomUUID();
  const inputPath = tmpPath(id, '_quoted_sticker_audio.bin');
  const outputPath = tmpPath(id, '_quoted_sticker_audio.mp3');

  if (!quotedSticker.audioMessage) {
    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('⚠️ *ESTA FIGURINHA NÃO TEM ÁUDIO*\nResponda a uma figurinha sonora para extrair a faixa com ' + comandoAudio + '.'),
    }, { quoted: msg });
    return;
  }

  if (!quotedSticker.key) {
    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI IDENTIFICAR A FIGURINHA*\nResponda à figurinha novamente com ' + comandoAudio + '.'),
    }, { quoted: msg });
    return;
  }

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } }).catch(() => {});

  try {
    const downloaded = await downloadMediaMessage(
      {
        key: quotedSticker.key,
        message: { audioMessage: quotedSticker.audioMessage },
      },
      'buffer',
      {},
      { logger: _logger, reuploadRequest: sock.updateMediaMessage }
    );
    const sourceAudio = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded || []);

    if (!sourceAudio.length) {
      throw new Error('O áudio incorporado na figurinha está vazio ou indisponível.');
    }
    if (sourceAudio.length > SIZE_LIMIT) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('⚠️ *ÁUDIO ACIMA DO LIMITE*\nO arquivo incorporado ultrapassa os 64 MB aceitos pelo WhatsApp.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }

    fs.writeFileSync(inputPath, sourceAudio, { flag: 'wx', mode: 0o600 });
    const converted = await ffmpeg(getFfmpegPath(), [
      '-y',
      '-i', inputPath,
      '-map', '0:a:0',
      '-vn',
      '-c:a', 'libmp3lame',
      '-b:a', '192k',
      '-ar', '44100',
      '-ac', '2',
      outputPath,
    ], 180000);

    if (!converted || !fs.existsSync(outputPath)) {
      throw new Error('O FFmpeg não conseguiu converter o áudio incorporado.');
    }

    const audioBuffer = fs.readFileSync(outputPath);
    if (!audioBuffer.length) throw new Error('O áudio convertido ficou vazio.');
    if (audioBuffer.length > SIZE_LIMIT) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('⚠️ *ÁUDIO ACIMA DO LIMITE*\nO arquivo extraído ultrapassa os 64 MB aceitos pelo WhatsApp.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }

    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('🎧 *ÁUDIO EXTRAÍDO*\nFormato: MP3 • 192 kbps'),
    }, { quoted: msg });
    await sock.sendMessage(jid, {
      audio: audioBuffer,
      mimetype: 'audio/mpeg',
      ptt: false,
    }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } }).catch(() => {});
    log.info('✅ Áudio extraído de figurinha sonora e enviado em MP3.');
  } catch (error) {
    log.error('[audio] Falha ao extrair áudio de figurinha sonora:', error.message);
    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI EXTRAIR O ÁUDIO*\nA figurinha pode ter expirado, estar danificada ou não permitir a extração.'),
    }, { quoted: msg }).catch(() => {});
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
  } finally {
    safeDel(inputPath, outputPath);
  }
}

async function handleQuotedVideoAudio(sock, msg, jid, quotedVideo, comandoAudio = '/audio') {
  const formatarMensagemDownloadCompacta = formatarMensagemAudioCompacta;
  if (!quotedVideo.key) {
    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI IDENTIFICAR O VÍDEO*\nResponda ao vídeo novamente com ' + comandoAudio + ' e tente outra vez.'),
    }, { quoted: msg });
    return;
  }

  const { randomUUID } = require('crypto');
  const id = randomUUID();
  const inputPath = tmpPath(id, '_quoted_video.bin');
  const outputPath = tmpPath(id, '_quoted_audio.mp3');

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } }).catch(() => {});

  try {
    const downloaded = await downloadMediaMessage(
      { key: quotedVideo.key, message: quotedVideo.message },
      'buffer',
      {},
      { logger: _logger, reuploadRequest: sock.updateMediaMessage }
    );
    const videoBuffer = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded || []);

    if (!videoBuffer.length) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('❌ *VÍDEO INDISPONÍVEL*\nO arquivo citado veio vazio. Envie o vídeo novamente e tente outra vez.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }
    if (videoBuffer.length > SIZE_LIMIT) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('⚠️ *VÍDEO ACIMA DO LIMITE*\nO arquivo ultrapassa os 64 MB aceitos para extração de áudio.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }

    fs.writeFileSync(inputPath, videoBuffer, { flag: 'wx', mode: 0o600 });
    const converted = await ffmpeg(getFfmpegPath(), [
      '-y',
      '-i', inputPath,
      '-map', '0:a:0',
      '-vn',
      '-c:a', 'libmp3lame',
      '-b:a', '192k',
      '-ar', '44100',
      '-ac', '2',
      outputPath,
    ], 180000);

    if (!converted || !fs.existsSync(outputPath)) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('⚠️ *NÃO ENCONTREI UMA FAIXA DE ÁUDIO*\nVerifique se o vídeo possui som e tente novamente.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }

    const audioBuffer = fs.readFileSync(outputPath);
    if (!audioBuffer.length) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('❌ *ÁUDIO VAZIO*\nA conversão não gerou uma faixa utilizável. Envie o vídeo novamente.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }
    if (audioBuffer.length > SIZE_LIMIT) {
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('⚠️ *ÁUDIO ACIMA DO LIMITE*\nO arquivo extraído ultrapassa os 64 MB aceitos pelo WhatsApp.'),
      }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
      return;
    }

    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('🎧 *ÁUDIO EXTRAÍDO*\nFormato: MP3 • 192 kbps'),
    }, { quoted: msg });
    await sock.sendMessage(jid, {
      audio: audioBuffer,
      mimetype: 'audio/mpeg',
      ptt: false,
    }, { quoted: msg });
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } }).catch(() => {});
    log.info('✅ Áudio extraído de vídeo citado e enviado.');
  } catch (error) {
    log.error('[audio] Falha ao extrair áudio do vídeo citado:', error.message);
    await sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI EXTRAIR O ÁUDIO*\nO vídeo pode ter expirado, estar danificado ou não conter som.'),
    }, { quoted: msg }).catch(() => {});
    await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
  } finally {
    safeDel(inputPath, outputPath);
  }
}

// !audio
async function handleAudioDownload(sock, msg, jid, caption) {
  const formatarMensagemDownloadCompacta = formatarMensagemAudioCompacta;
  const comandoAudio = String(caption || '').trim().split(/\s+/)[0] || '/audio';
  const quotedSticker = getQuotedStickerContext(msg, jid);
  if (quotedSticker) {
    await handleQuotedStickerAudio(sock, msg, jid, quotedSticker, comandoAudio);
    return;
  }

  const quotedVideo = getQuotedVideoContext(msg, jid);
  if (quotedVideo) {
    await handleQuotedVideoAudio(sock, msg, jid, quotedVideo, comandoAudio);
    return;
  }

  let link = caption.replace(/^[!.,\/]*audio\s*/i, '').trim();
  if (!link || !link.startsWith('http')) {
    return sock.sendMessage(jid, {
      text: formatarMensagemDownloadCompacta('⚠️ *COMO USAR O ÁUDIO*\nEnvie um link de vídeo ou responda a um vídeo ou figurinha sonora com ' + comandoAudio + '.\nEx.: *' + comandoAudio + ' https://youtu.be/xxx*'),
    }, { quoted: msg });
  }
  link = await aceitarLinkDownload(sock, msg, jid, link, { formatoAudioCompacto: true });
  if (!link) return;

  await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } });

  const { randomUUID } = require('crypto');
  const id = randomUUID();

  if (isTikTokPhotoUrl(link)) {
    const ffmpegBin = getFfmpegPath();
    const cookieContext = createTikTokCookieContext(id);
    let outputDir = null;
    const outPath = tmpPath(id, '_tiktok_photo_audio.mp3');

    try {
      const downloaded = await downloadTikTokPhotoAudio(link, id, cookieContext.cookieFilePath);
      outputDir = downloaded.outputDir;

      const converted = await ffmpeg(ffmpegBin, [
        '-y', '-i', downloaded.file,
        '-map', '0:a:0',
        '-vn',
        '-c:a', 'libmp3lame',
        '-b:a', '192k',
        '-ar', '44100',
        '-ac', '2',
        outPath,
      ], 180000);

      if (!converted || !fs.existsSync(outPath)) {
        throw new Error('O FFmpeg não conseguiu converter a faixa de áudio.');
      }

      const audioBuffer = fs.readFileSync(outPath);
      if (!audioBuffer.length || audioBuffer.length > SIZE_LIMIT) {
        throw new Error('O áudio convertido está vazio ou excede o limite de 64 MB.');
      }

      const username = (() => {
        try { const parts = new URL(link).pathname.split('/'); return parts[1]?.startsWith('@') ? parts[1].slice(1) : null; }
        catch { return null; }
      })();
      let infoCaption = '🎧 *ÁUDIO EXTRAÍDO*\n\n📍 *Plataforma:* TikTok\n';
      infoCaption += '🎵 *Áudio:* Faixa da publicação de fotos\n';
      if (username) infoCaption += '👤 *Criador:* @' + username + '\n';
      infoCaption += '🎚️ *Qualidade:* MP3 192kbps\n';
      infoCaption += '💾 *Tamanho:* ' + (audioBuffer.length / 1024 / 1024).toFixed(1) + ' MB\n\n';
      infoCaption += '🔗 ' + link;

      await sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta(infoCaption) }, { quoted: msg });
      await sock.sendMessage(jid, { audio: audioBuffer, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
      await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
      log.info('✅ Áudio extraído de publicação de fotos do TikTok e enviado!');
    } catch (error) {
      log.warn('[audio] Falha ao extrair áudio de publicação de fotos do TikTok:', error.message);
      await sock.sendMessage(jid, {
        text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI EXTRAIR O ÁUDIO*\nConfira se a publicação do TikTok possui som e continua disponível.'),
      }, { quoted: msg }).catch(() => {});
      await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } }).catch(() => {});
    } finally {
      cookieContext.cleanup();
      safeDel(outPath);
      if (outputDir) fs.rmSync(outputDir, { recursive: true, force: true });
    }
    return;
  }

  const ytdlp = await getYtDlpPath();
  const ffmpegBin = getFfmpegPath();
  const rawTemplate = tmpPath(id, '_raw.%(ext)s');
  const outPath = tmpPath(id, '_out.mp3');

  // Metadados em background
  const metaPromise = fetchMeta(ytdlp, link, [], { groupId: jid });

  const dlArgs = [...getYtDlpArgs(), '--no-playlist', '-x', '--audio-format', 'best', '--audio-quality', '0', '--max-filesize', '100m', '-o', rawTemplate, link];
  const { ok: dlOk } = await ytDlp(ytdlp, dlArgs, 90000, { groupId: jid });
  if (!dlOk) return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta('❌ *ÁUDIO NÃO DISPONÍVEL*\nNão consegui extrair o som desse link. Confira se a publicação continua ativa.') }, { quoted: msg });

  const base = rawTemplate.replace('.%(ext)s', '');
  const rawPath = ['.mp3','.m4a','.opus','.ogg','.webm','.aac','.flac','.wav'].map(e => base + e).find(p => fs.existsSync(p)) || null;
  if (!rawPath) return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta('❌ *ARQUIVO DE ÁUDIO NÃO LOCALIZADO*\nA plataforma não entregou a faixa esperada.') }, { quoted: msg });

  const encOk = await ffmpeg(ffmpegBin, [
    '-y', '-i', rawPath,
    '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-ar', '44100', '-ac', '2', outPath
  ]);
  safeDel(rawPath);

  if (!encOk || !fs.existsSync(outPath)) return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta('❌ *NÃO CONSEGUI PREPARAR O ÁUDIO*\nO download foi concluído, mas a conversão para MP3 falhou.') }, { quoted: msg });

  const audioBuffer = fs.readFileSync(outPath);
  safeDel(outPath);

  if (audioBuffer.length > SIZE_LIMIT) return sock.sendMessage(jid, { text: formatarMensagemDownloadCompacta('⚠️ *ÁUDIO ACIMA DO LIMITE*\nO arquivo ultrapassa os 64 MB aceitos pelo WhatsApp.') }, { quoted: msg });

  const meta = await metaPromise;

  const buildAudioCaption = (meta, fileSizeBytes, sourceLink) => {
    const titulo     = meta?.title || null;
    const autor      = meta?.uploader || meta?.channel || meta?.artist || meta?.creator || null;
    const album      = meta?.album || null;
    const durSec     = meta?.duration || 0;
    const durStr     = durSec ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}` : null;
    const views      = meta?.view_count    ? Number(meta.view_count).toLocaleString('pt-BR')    : null;
    const likes      = meta?.like_count    ? Number(meta.like_count).toLocaleString('pt-BR')    : null;
    const fileSize   = fileSizeBytes       ? `${(fileSizeBytes / 1024 / 1024).toFixed(1)} MB`  : null;
    const tags       = meta?.tags?.length  ? meta.tags.slice(0, 5).map(t => `#${t}`).join(' ') : null;
    const uploadDate = meta?.upload_date
      ? `${meta.upload_date.slice(6,8)}/${meta.upload_date.slice(4,6)}/${meta.upload_date.slice(0,4)}`
      : null;

    const platform =
      /youtube\.com|youtu\.be/i.test(sourceLink) ? '▶️ YouTube'   :
      /soundcloud/i.test(sourceLink)             ? '🔊 SoundCloud' :
      /spotify/i.test(sourceLink)                ? '🎧 Spotify'    :
      /tiktok/i.test(sourceLink)                 ? '🎵 TikTok'     :
      /instagram/i.test(sourceLink)              ? '📸 Instagram'   :
      /twitter\.com|x\.com/i.test(sourceLink)    ? '🐦 Twitter/X'  :
      '🌐 Web';

    let txt = `🎧 *ÁUDIO EXTRAÍDO*\n\n📍 *Plataforma:* ${platform}\n`;
    if (titulo)     txt += `🎵 *Título:* ${titulo}\n`;
    if (autor)      txt += `👤 *Artista/Canal:* ${autor}\n`;
    if (album)      txt += `💿 *Álbum:* ${album}\n`;
    if (durStr)     txt += `⏱️ *Duração:* ${durStr}\n`;
    if (uploadDate) txt += `📅 *Postado em:* ${uploadDate}\n`;
    txt += `🎚️ *Qualidade:* MP3 192kbps\n`;
    if (fileSize)   txt += `💾 *Tamanho:* ${fileSize}\n`;
    if (views || likes) txt += `\n`;
    if (views)      txt += `👁️ *Views:* ${views}\n`;
    if (likes)      txt += `❤️ *Curtidas:* ${likes}\n`;
    if (tags)       txt += `\n🏷️ *Tags:* ${tags}\n`;
    txt += `\n🔗 ${sourceLink}`;
    return formatarMensagemDownloadCompacta(txt);
  };

  const infoCaption = buildAudioCaption(meta, audioBuffer.length, link);
  await sock.sendMessage(jid, { text: infoCaption }, { quoted: msg });
  await sock.sendMessage(jid, { audio: audioBuffer, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
  await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
  log.info('✅ Áudio MP3 enviado!');
}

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

  const pending = [...new Set(pendingMusic.values())]
    .find(item => item?.interactiveToken === token);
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
    ? [...new Set(pendingMusic.values())].find(item => item?.interactiveToken === interactiveToken)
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
    ? [...new Set(pendingMusic.values())].find(item => item?.interactiveToken === interactiveToken)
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

function tmpPath(id, suffix) {
  const dir = path.join(require('os').tmpdir(), 'piroquinhas-tmp');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${id}${suffix}`);
}

function playTmpPath(id, suffix) {
  return localMediaCache.getTempPath(`${id}${suffix}`) || tmpPath(id, suffix);
}

function safeDel(...paths) {
  for (const p of paths) { try { if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch {} }
}

// ─── Limpeza de arquivos temporários órfãos ────────────────────────────────────
function limparTmpAntigos(maxIdadeMs = 10 * 60 * 1000) {
  try {
    const dirs = [path.join(require('os').tmpdir(), 'piroquinhas-tmp')];
    if (localMediaCache.enabled) dirs.push(localMediaCache.paths.temp);

    const agora = Date.now();
    let removidos = 0;

    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        const fp = path.join(dir, f);
        try {
          const stat = fs.statSync(fp);
          if (stat.isFile() && (agora - stat.mtimeMs) > maxIdadeMs) {
            fs.unlinkSync(fp);
            removidos++;
          }
        } catch {}
      }
    }

    if (removidos > 0) log.info(`🧹 Limpeza tmp: ${removidos} arquivo(s) removido(s).`);
  } catch (e) {
    log.error('[limparTmpAntigos] Erro:', e.message);
  }
}

// ──────────────────────────────────────────────────────────────────────────────

// ─── Wrapper de segurança ───────────────────────────────────────────────────
// Garante que QUALQUER erro não tratado dentro de um handler de download:
//  1) não deixe a reação ⏳ travada pro usuário pra sempre;
//  2) avise o usuário em vez de falhar em silêncio;
//  3) seja logado de forma consistente.
function safeHandler(fn) {
  const wrapped = async function (...args) {
    const [sock, msg, jid] = args;
    try {
      return await fn(...args);
    } catch (err) {
      log.error(`❌ Erro em ${fn.name || 'handler de download'}: ${err.message}`);
      try {
        await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
        await sock.sendMessage(
          jid,
          {
            text: fn.name === 'handleAudioDownload'
              ? formatarMensagemAudioCompacta('❌ *ERRO AO PROCESSAR O DOWNLOAD*\nNão consegui concluir esse pedido agora. Confira o link e tente novamente em instantes.')
              : ['handleSave', 'handleTiktok'].includes(fn.name)
                ? formatarMensagemDownloadCompacta('❌ *ERRO AO PROCESSAR O DOWNLOAD*\nNão consegui concluir esse pedido agora. Confira o link e tente novamente em instantes.')
                : '❌ *ERRO AO PROCESSAR O DOWNLOAD*\nNão consegui concluir esse pedido agora. Confira o link e tente novamente em instantes.',
          },
          { quoted: msg }
        );
      } catch (notifyErr) {
        log.error('❌ Falha até ao notificar erro ao usuário:', notifyErr.message);
      }
    }
  };
  Object.defineProperty(wrapped, 'name', { value: fn.name });
  return wrapped;
}

module.exports = {
  setLogger,
  handleSave:          safeHandler(handleSave),
  handleSaveRec:       safeHandler(handleSaveRec),
  handleTiktok:        safeHandler(handleTiktok),
  handleAudioDownload: safeHandler(handleAudioDownload),
  handleSom:           safeHandler(handleSom),
  handlePlaylistSave:  safeHandler(handlePlaylistSave),
  handlePlayMp4:       safeHandler(handlePlayMp4),
  handlePlayDoc:       safeHandler(handlePlayDoc),
  handlePinterest:     safeHandler(handlePinterest),
  getYoutubeAudioForSticker,
  downloadVideoForSoundSticker,
  _getSplayPlatform: getSplayPlatform,
  _buildSplayVideoArgs: buildSplayVideoArgs,
  _formatarResultadoPlay: formatarResultadoPlay,
  _enviarApresentacaoPlay: enviarApresentacaoPlay,
  getYtDlpPath,
  getYtDlpArgs,
  _getPendingMusicKeys: getPendingMusicKeys,
  _createYoutubeCookieContext: createYoutubeCookieContext,
  _normalizeTikTokCookies: normalizeTikTokCookies,
  _createTikTokCookieContext: createTikTokCookieContext,
  _argsWithoutYoutubeCookies: argsWithoutYoutubeCookies,
  _findPendingMusicForMessage: findPendingMusicForMessage,
  _getQuotedVideoContext: getQuotedVideoContext,
  _getQuotedStickerContext: getQuotedStickerContext,
  _storePendingMusicForMessage: storePendingMusicForMessage,
  _getYtDlpFfmpegLocation: getYtDlpFfmpegLocation,
  getYtDlpYouTubeArgs,
  _normalizeYoutubeCookies: normalizeYoutubeCookies,
  _normalizeInstagramCookies: normalizeInstagramCookies,
  _createInstagramCookieContext: createInstagramCookieContext,
  _normalizeXCookies: normalizeXCookies,
  _createXCookieContext: createXCookieContext,
  _isXUrl: isXUrl,
  _buildXVideoArgs: buildXVideoArgs,
  _parseYtDlpJson: parseYtDlpJson,
  _isYouTubeTarget: isYouTubeTarget,
  _getYtDlpUserError: getYtDlpUserError,
  _getMusicNotFoundMessage: getMusicNotFoundMessage,
  getFfmpegPath,
  getFfprobePath,
  limparTmpAntigos,
  _isPublicAddress: isPublicAddress,
  _validateExternalUrl: validateExternalUrl,
  _requestExternalResponse: requestExternalResponse,
  _listTiktokPhotoFiles: listTiktokPhotoFiles,
  _isTikTokPhotoUrl: isTikTokPhotoUrl,
  _buildTikTokPhotoArgs: buildTikTokPhotoArgs,
  _buildTikTokPhotoCaption: buildTikTokPhotoCaption,
  _formatTikTokPhotoDate: formatTikTokPhotoDate,
  _buildTikTokPhotoAudioArgs: buildTikTokPhotoAudioArgs,
  _listTikTokAudioFiles: listTikTokAudioFiles,
  _buildTikTokVideoArgs: buildTikTokVideoArgs,
  _buildTikTokCaption: buildTiktokCaption,
  _buildPlayMp4Caption: buildPlayMp4Caption,
  _formatarMensagemDownloadCompacta: formatarMensagemDownloadCompacta,
};
