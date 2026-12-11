const https = require('https');
const http  = require('http');

const DEFAULT_TIMEOUT = 15000;
const MAX_HEADER_SIZE = 64 * 1024;
const MAX_REDIRECTS = 5;
const DEFAULT_UA      = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

/**
 * fetchBuffer — baixa qualquer URL e retorna um Buffer.
 * Segue redirecionamentos automaticamente (até 5).
 */
function fetchBuffer(url, options = {}, _redirects = 0) {
  return new Promise((resolve, reject) => {
    if (_redirects > MAX_REDIRECTS) return reject(new Error('fetchBuffer: muitos redirecionamentos'));

    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      return reject(new Error('fetchBuffer: URL inválida'));
    }

    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return reject(new Error('fetchBuffer: protocolo não suportado'));
    }

    // Opcional: restringe o destino e também cada redirecionamento.
    if (Array.isArray(options.allowedHosts) && options.allowedHosts.length) {
      const allowed = options.allowedHosts.some(host => {
        const candidate = String(host).toLowerCase();
        const hostname = parsedUrl.hostname.toLowerCase();
        return candidate.startsWith('.')
          ? hostname.endsWith(candidate)
          : hostname === candidate;
      });
      if (!allowed) return reject(new Error('fetchBuffer: host de destino não permitido'));
    }

    const maxBytes = Number(options.maxBytes);
    const hasMaxBytes = Number.isFinite(maxBytes) && maxBytes > 0;
    const lib = parsedUrl.protocol === 'https:' ? https : http;
    const req = lib.get(parsedUrl, {
      timeout: options.timeout || DEFAULT_TIMEOUT,
      maxHeaderSize: MAX_HEADER_SIZE,
      headers: { 'User-Agent': DEFAULT_UA, ...(options.headers || {}) },
    }, res => {
      // Segue redirect 301/302/303/307/308, validando o novo destino na chamada seguinte.
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        let redirectUrl;
        try { redirectUrl = new URL(res.headers.location, parsedUrl).toString(); }
        catch { return reject(new Error('fetchBuffer: redirecionamento inválido')); }
        return resolve(fetchBuffer(redirectUrl, options, _redirects + 1));
      }

      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error(`fetchBuffer: HTTP ${res.statusCode} em ${parsedUrl.hostname}`));
      }

      const declaredLength = Number(res.headers['content-length']);
      if (hasMaxBytes && Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        res.once('error', () => {});
        res.destroy();
        return reject(new Error(`fetchBuffer: resposta excede o limite de ${maxBytes} bytes`));
      }

      const chunks = [];
      let receivedBytes = 0;
      let exceededLimit = false;
      res.on('data', chunk => {
        if (exceededLimit) return;
        receivedBytes += chunk.length;
        if (hasMaxBytes && receivedBytes > maxBytes) {
          exceededLimit = true;
          res.destroy();
          reject(new Error(`fetchBuffer: resposta excede o limite de ${maxBytes} bytes`));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (!exceededLimit) resolve(Buffer.concat(chunks));
      });
      res.on('error', error => {
        if (!exceededLimit) reject(error);
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`fetchBuffer: timeout em ${parsedUrl.hostname}`));
    });
  });
}

/**
 * fetchJson — GET ou POST, retorna objeto JS parseado.
 * @param {string} url
 * @param {object} options — { method, headers, body, timeout }
 */
function fetchJson(url, options = {}, _redirects = 0) {
  return new Promise((resolve, reject) => {
    if (_redirects > MAX_REDIRECTS) return reject(new Error('fetchJson: muitos redirecionamentos'));
    const method  = (options.method || 'GET').toUpperCase();
    const headers = {
      'User-Agent': DEFAULT_UA,
      'Accept':     'application/json',
      ...(options.headers || {}),
    };
    const body = options.body ? Buffer.from(options.body) : null;
    if (body) headers['Content-Length'] = body.length;

    const parsed = new URL(url);
    const lib    = parsed.protocol === 'https:' ? https : http;

    const req = lib.request({
      hostname : parsed.hostname,
      port     : parsed.port || undefined,
      path     : parsed.pathname + parsed.search,
      method,
      headers,
      timeout  : options.timeout || DEFAULT_TIMEOUT,
      maxHeaderSize: MAX_HEADER_SIZE,
    }, res => {
      // Segue redirect em GET
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && method === 'GET') {
        res.resume();
        let redirectUrl;
        try { redirectUrl = new URL(res.headers.location, parsed).toString(); }
        catch { return reject(new Error('fetchJson: redirecionamento inválido')); }
        return resolve(fetchJson(redirectUrl, options, _redirects + 1));
      }

      let str = '';
      res.setEncoding('utf8');
      res.on('data',  chunk => str += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(str)); }
        catch { reject(new Error(`fetchJson: JSON inválido (HTTP ${res.statusCode}): ${str.slice(0, 300)}`)); }
      });
      res.on('error', reject);
    });

    req.on('error',   reject);
    req.on('timeout', () => { req.destroy(); reject(new Error(`fetchJson: timeout em ${url}`)); });

    if (body) req.write(body);
    req.end();
  });
}

module.exports = { fetchBuffer, fetchJson };