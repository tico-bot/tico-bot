'use strict';

const fs = require('fs');
const path = require('path');

const { log } = require('./log');
const { tmpPath, safeDel } = require('./temporarios');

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
    const local = path.join(__dirname, '..', '../../tiktok_cookies.txt');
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
        const local = path.join(__dirname, '..', '../../instagram_cookies.txt');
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
      const local = path.join(__dirname, '..', '../../', filename);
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
    const local = path.join(__dirname, '..', '../../youtube_cookies.txt');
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

module.exports = {
  normalizeYoutubeCookies,
  normalizeTikTokCookies,
  createTikTokCookieContext,
  normalizeInstagramCookies,
  createInstagramCookieContext,
  normalizeXCookies,
  createXCookieContext,
  createYoutubeCookieContext,
  argsWithoutYoutubeCookies,
};
