'use strict';

const https = require('https');
const http = require('http');

const DEFAULT_TIMEOUT = 15000;
const MAX_HEADER_SIZE = 64 * 1024;
const MAX_REDIRECTS = 5;
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

/**
 * Tico Connect: transporte HTTP partilhado pelo processo do bot.
 *
 * Mantém a superfície pequena e previsível:
 * - fetchBuffer: transfere conteúdo binário com limites opcionais;
 * - fetchJson: obtém e interpreta respostas JSON.
 *
 * Validações específicas de domínio (SSRF, hosts permitidos, autenticação,
 * schemas de API) continuam a pertencer aos adaptadores de cada integração.
 */
function fetchBuffer(url, options = {}, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > MAX_REDIRECTS) {
      return reject(new Error('fetchBuffer: muitos redirecionamentos'));
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      return reject(new Error('fetchBuffer: URL inválida'));
    }

    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return reject(new Error('fetchBuffer: protocolo não suportado'));
    }

    if (Array.isArray(options.allowedHosts) && options.allowedHosts.length) {
      const allowed = options.allowedHosts.some(host => {
        const candidate = String(host).toLowerCase();
        const hostname = parsedUrl.hostname.toLowerCase();
        return candidate.startsWith('.')
          ? hostname.endsWith(candidate)
          : hostname === candidate;
      });
      if (!allowed) {
        return reject(new Error('fetchBuffer: host de destino não permitido'));
      }
    }

    const maxBytes = Number(options.maxBytes);
    const hasMaxBytes = Number.isFinite(maxBytes) && maxBytes > 0;
    const transport = parsedUrl.protocol === 'https:' ? https : http;
    const request = transport.get(parsedUrl, {
      timeout: options.timeout || DEFAULT_TIMEOUT,
      maxHeaderSize: MAX_HEADER_SIZE,
      headers: { 'User-Agent': DEFAULT_UA, ...(options.headers || {}) },
    }, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
        response.resume();
        let redirectUrl;
        try {
          redirectUrl = new URL(response.headers.location, parsedUrl).toString();
        } catch {
          return reject(new Error('fetchBuffer: redirecionamento inválido'));
        }
        return resolve(fetchBuffer(redirectUrl, options, redirects + 1));
      }

      if (response.statusCode < 200 || response.statusCode >= 300) {
        response.resume();
        return reject(new Error(`fetchBuffer: HTTP ${response.statusCode} em ${parsedUrl.hostname}`));
      }

      const declaredLength = Number(response.headers['content-length']);
      if (hasMaxBytes && Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        response.once('error', () => {});
        response.destroy();
        return reject(new Error(`fetchBuffer: resposta excede o limite de ${maxBytes} bytes`));
      }

      const chunks = [];
      let receivedBytes = 0;
      let exceededLimit = false;
      response.on('data', chunk => {
        if (exceededLimit) return;
        receivedBytes += chunk.length;
        if (hasMaxBytes && receivedBytes > maxBytes) {
          exceededLimit = true;
          response.destroy();
          reject(new Error(`fetchBuffer: resposta excede o limite de ${maxBytes} bytes`));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        if (!exceededLimit) resolve(Buffer.concat(chunks));
      });
      response.on('error', error => {
        if (!exceededLimit) reject(error);
      });
    });

    request.on('error', reject);
    request.on('timeout', () => {
      request.destroy();
      reject(new Error(`fetchBuffer: timeout em ${parsedUrl.hostname}`));
    });
  });
}

/**
 * Executa um GET/POST HTTP e interpreta o corpo como JSON.
 * @param {string} url
 * @param {{ method?: string, headers?: object, body?: string|Buffer, timeout?: number }} options
 */
function fetchJson(url, options = {}, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > MAX_REDIRECTS) {
      return reject(new Error('fetchJson: muitos redirecionamentos'));
    }

    const method = (options.method || 'GET').toUpperCase();
    const headers = {
      'User-Agent': DEFAULT_UA,
      Accept: 'application/json',
      ...(options.headers || {}),
    };
    const body = options.body ? Buffer.from(options.body) : null;
    if (body) headers['Content-Length'] = body.length;

    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      return reject(new Error('fetchJson: URL inválida'));
    }

    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return reject(new Error('fetchJson: protocolo não suportado'));
    }

    const transport = parsedUrl.protocol === 'https:' ? https : http;
    const request = transport.request({
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || undefined,
      path: parsedUrl.pathname + parsedUrl.search,
      method,
      headers,
      timeout: options.timeout || DEFAULT_TIMEOUT,
      maxHeaderSize: MAX_HEADER_SIZE,
    }, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) &&
          response.headers.location && method === 'GET') {
        response.resume();
        let redirectUrl;
        try {
          redirectUrl = new URL(response.headers.location, parsedUrl).toString();
        } catch {
          return reject(new Error('fetchJson: redirecionamento inválido'));
        }
        return resolve(fetchJson(redirectUrl, options, redirects + 1));
      }

      let raw = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { raw += chunk; });
      response.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch {
          reject(new Error(`fetchJson: JSON inválido (HTTP ${response.statusCode}): ${raw.slice(0, 300)}`));
        }
      });
      response.on('error', reject);
    });

    request.on('error', reject);
    request.on('timeout', () => {
      request.destroy();
      reject(new Error(`fetchJson: timeout em ${url}`));
    });

    if (body) request.write(body);
    request.end();
  });
}

module.exports = {
  DEFAULT_TIMEOUT,
  MAX_HEADER_SIZE,
  MAX_REDIRECTS,
  fetchBuffer,
  fetchJson,
};
