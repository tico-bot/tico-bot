'use strict';

const { VIDEO_INPUT_MAX_SECONDS } = require('../../../services/tico-media/video-policy');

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

module.exports = {
  isYouTubeTarget,
  isXUrl,
  buildXVideoArgs,
  getSplayPlatform,
  buildSplayVideoArgs,
  buildTikTokVideoArgs,
};
