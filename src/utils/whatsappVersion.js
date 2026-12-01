'use strict';

const WHATSAPP_SW_URL = 'https://web.whatsapp.com/sw.js';
const WPP_CONNECT_VERSION_URL = 'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/versions.json';
const REQUEST_TIMEOUT_MS = 8_000;
const BROWSER_HEADERS = {
  accept: '*/*',
  'sec-fetch-site': 'none',
  'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

function normaliseVersion(version) {
  if (!Array.isArray(version) || version.length < 3) {
    throw new TypeError('A versão do WhatsApp precisa conter três componentes numéricos.');
  }

  const normalized = version.slice(0, 3).map(Number);
  if (!normalized.every(Number.isSafeInteger) || normalized.some(value => value <= 0)) {
    throw new TypeError('A versão do WhatsApp contém componentes inválidos.');
  }

  return normalized;
}

function versionKey(version) {
  return normaliseVersion(version).join('.');
}

function parseWhatsAppWebVersion(script) {
  // O sw.js actual inclui client_revision dentro de JSON escapado (com várias barras invertidas).
  // Capturamos pelo nome do campo e pelo separador até ao número, sem depender da quantidade de escapes.
  const match = String(script).match(/client_revision[^0-9]{1,12}(\d+)/);
  if (!match) {
    throw new Error('A revisão client_revision não foi encontrada em web.whatsapp.com/sw.js.');
  }

  const revision = Number(match[1]);
  if (!Number.isSafeInteger(revision) || revision <= 0) {
    throw new Error('O WhatsApp Web retornou uma revisão inválida.');
  }

  return [2, 3000, revision];
}

function parseWppConnectVersion(payload) {
  const candidate = payload?.currentVersion || payload?.currentAlpha;
  if (typeof candidate !== 'string') {
    throw new Error('O registro WPPConnect não informou currentVersion/currentAlpha.');
  }

  const match = candidate.trim().match(/^(\d+)\.(\d+)\.(\d+)(?:[-+][\w.-]+)?$/);
  if (!match) {
    throw new Error(`Versão WPPConnect inválida: ${candidate}`);
  }

  return normaliseVersion(match.slice(1, 4));
}

async function getText(fetchImpl, url) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('A API fetch não está disponível neste Node.js.');
  }

  const response = await fetchImpl(url, {
    method: 'GET',
    headers: BROWSER_HEADERS,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: 'no-store',
  });

  if (!response?.ok) {
    throw new Error(`HTTP ${response?.status ?? 'desconhecido'} ao consultar ${url}.`);
  }

  return response.text();
}

/**
 * Busca a versão atual do WhatsApp Web antes de usar versões publicadas por
 * terceiros. O Baileys 6.7.x pode anunciar como "latest" uma revisão antiga.
 *
 * Fontes, em ordem:
 * 1. Revisão em uso pelo próprio WhatsApp Web (sw.js).
 * 2. Registro público mantido pelo WPPConnect.
 * 3. Fallback do próprio Baileys, se as duas fontes anteriores falharem.
 *
 * `excludeVersions` permite evitar uma revisão que já recebeu 405 nesta
 * execução, em vez de entrar num ciclo infinito com a mesma versão.
 */
async function resolveWhatsAppVersion({
  fetchImpl = globalThis.fetch,
  fetchBaileysVersion,
  excludeVersions = [],
  log = console.warn,
} = {}) {
  const excluded = new Set(excludeVersions.map(value => {
    try { return Array.isArray(value) ? versionKey(value) : String(value); }
    catch { return String(value); }
  }));

  const sources = [
    {
      name: 'WhatsApp Web sw.js',
      resolve: async () => parseWhatsAppWebVersion(await getText(fetchImpl, WHATSAPP_SW_URL)),
    },
    {
      name: 'registro WPPConnect',
      resolve: async () => parseWppConnectVersion(JSON.parse(await getText(fetchImpl, WPP_CONNECT_VERSION_URL))),
    },
    {
      name: 'fallback Baileys',
      resolve: async () => {
        if (typeof fetchBaileysVersion !== 'function') {
          throw new Error('Fallback fetchLatestBaileysVersion indisponível.');
        }
        const result = await fetchBaileysVersion();
        return normaliseVersion(result?.version);
      },
    },
  ];

  const errors = [];
  for (const source of sources) {
    try {
      const version = normaliseVersion(await source.resolve());
      const key = versionKey(version);
      if (excluded.has(key)) {
        log(`[Baileys] ${source.name} retornou a versão ${key}, já recusada por 405; ignorando.`);
        continue;
      }

      return { version, source: source.name };
    } catch (error) {
      errors.push(`${source.name}: ${error?.message || error}`);
      log(`[Baileys] Não foi possível obter a versão por ${source.name}: ${error?.message || error}`);
    }
  }

  const suffix = errors.length ? ` Fontes consultadas: ${errors.join(' | ')}` : '';
  throw new Error(`Todas as versões disponíveis já falharam ou foram recusadas pelo WhatsApp.${suffix}`);
}

module.exports = {
  WHATSAPP_SW_URL,
  WPP_CONNECT_VERSION_URL,
  normaliseVersion,
  versionKey,
  parseWhatsAppWebVersion,
  parseWppConnectVersion,
  resolveWhatsAppVersion,
};
