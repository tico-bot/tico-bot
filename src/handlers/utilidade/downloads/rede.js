'use strict';

const dns = require('node:dns').promises;
const https = require('node:https');
const net = require('node:net');

const { log } = require('./log');
const { formatarMensagemDownloadCompacta, formatarMensagemAudio } = require('./legendas');

const MAX_EXTERNAL_RESPONSE_HEADER_SIZE = 64 * 1024;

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
        ? formatarMensagemAudio(texto)
        : formatoCompacto ? formatarMensagemDownloadCompacta(texto) : texto,
    }, { quoted: msg });
    return null;
  }
}

module.exports = {
  MAX_EXTERNAL_RESPONSE_HEADER_SIZE,
  isPublicAddress,
  validateExternalUrl,
  requestExternalResponse,
  expandirUrl,
  aceitarLinkDownload,
};
