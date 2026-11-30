'use strict';

const { logError } = require('../../utils/logging');

const CACHE_TTL_MS = 60_000;
const MAX_STALE_MS = 15 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;

const FX_URL = 'https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL';
const CRYPTO_URL = 'https://api.coingecko.com/api/v3/coins/markets?vs_currency=brl&ids=bitcoin,ethereum,solana,usd-coin&price_change_percentage=24h';

const CRYPTO_ASSETS = [
  { id: 'bitcoin', name: 'BITCOIN', symbol: 'BTC/BRL', emoji: '₿', precision: 2, period: 'nas últimas 24h' },
  { id: 'ethereum', name: 'ETHEREUM', symbol: 'ETH/BRL', emoji: '🔷', precision: 2, period: 'nas últimas 24h' },
  { id: 'solana', name: 'SOLANA', symbol: 'SOL/BRL', emoji: '🟣', precision: 2, period: 'nas últimas 24h' },
  { id: 'usd-coin', name: 'USD COIN', symbol: 'USDC/BRL', emoji: '💵', precision: 4, period: 'nas últimas 24h' },
];

const FIAT_ASSETS = [
  { key: 'USDBRL', name: 'DÓLAR COMERCIAL', symbol: 'USD/BRL', emoji: '💵', precision: 4, period: 'no dia' },
  { key: 'EURBRL', name: 'EURO EUROPEU', symbol: 'EUR/BRL', emoji: '💶', precision: 4, period: 'no dia' },
];

let cachedSnapshot = null;
let cachedAt = 0;
let inFlightRequest = null;

function toFiniteNumber(value, fieldName) {
  if (value === null || value === undefined || String(value).trim() === '') {
    throw new Error('Cotação ausente no campo ' + fieldName + '.');
  }
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new Error('Cotação inválida recebida no campo ' + fieldName + '.');
  }
  return number;
}

function normalizeMarketAsset({ name, symbol, emoji, precision, period, price, change, low, high }) {
  const asset = {
    name,
    symbol,
    emoji,
    precision,
    period,
    price: toFiniteNumber(price, symbol + '.price'),
    change: toFiniteNumber(change, symbol + '.change'),
    low: toFiniteNumber(low, symbol + '.low'),
    high: toFiniteNumber(high, symbol + '.high'),
  };

  if (asset.price <= 0 || asset.low <= 0 || asset.high <= 0 || asset.low > asset.high) {
    throw new Error('A API retornou uma faixa de preços inválida para ' + symbol + '.');
  }
  return asset;
}

async function fetchJson(fetchImpl, url) {
  const response = await fetchImpl(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response?.ok) {
    throw new Error('A fonte de cotações respondeu com HTTP ' + (response?.status || 'desconhecido') + '.');
  }
  return response.json();
}

async function fetchMarketSnapshot(fetchImpl = globalThis.fetch, fetchedAt = new Date()) {
  if (typeof fetchImpl !== 'function') throw new Error('A consulta de cotações não possui suporte a HTTP.');

  const [fxData, cryptoData] = await Promise.all([
    fetchJson(fetchImpl, FX_URL),
    fetchJson(fetchImpl, CRYPTO_URL),
  ]);

  const fiatAssets = FIAT_ASSETS.map(config => {
    const quote = fxData?.[config.key];
    if (!quote) throw new Error('A fonte de câmbio não retornou ' + config.symbol + '.');
    return normalizeMarketAsset({
      ...config,
      price: quote.bid,
      change: quote.pctChange,
      low: quote.low,
      high: quote.high,
    });
  });

  if (!Array.isArray(cryptoData)) throw new Error('A fonte de criptomoedas retornou dados inválidos.');
  const cryptoAssets = CRYPTO_ASSETS.map(config => {
    const quote = cryptoData.find(item => item?.id === config.id);
    if (!quote) throw new Error('A fonte de criptomoedas não retornou ' + config.name + '.');
    return normalizeMarketAsset({
      ...config,
      price: quote.current_price,
      change: quote.price_change_percentage_24h,
      low: quote.low_24h,
      high: quote.high_24h,
    });
  });

  return {
    assets: [...fiatAssets, ...cryptoAssets],
    fetchedAt: new Date(fetchedAt).toISOString(),
    stale: false,
  };
}

async function getMarketSnapshot({
  fetchImpl = globalThis.fetch,
  now = Date.now,
  forceRefresh = false,
} = {}) {
  const currentTime = now();
  if (!forceRefresh && cachedSnapshot && currentTime - cachedAt < CACHE_TTL_MS) {
    return { ...cachedSnapshot, cached: true };
  }
  if (inFlightRequest) return inFlightRequest;

  inFlightRequest = (async () => {
    try {
      const snapshot = await fetchMarketSnapshot(fetchImpl, new Date(currentTime));
      cachedSnapshot = snapshot;
      cachedAt = now();
      return { ...snapshot, cached: false };
    } catch (error) {
      if (cachedSnapshot && currentTime - cachedAt <= MAX_STALE_MS) {
        return { ...cachedSnapshot, stale: true, cached: true };
      }
      throw error;
    } finally {
      inFlightRequest = null;
    }
  })();

  return inFlightRequest;
}

function formatBrl(value, precision = 2) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  }).format(value);
}

function formatPercent(value) {
  const amount = new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: 'always',
  }).format(value);

  if (value > 0) return { text: '▲ ' + amount + '% (Subiu)', direction: 'up' };
  if (value < 0) return { text: '▼ ' + amount + '% (Caiu)', direction: 'down' };
  return { text: '▬ 0,00% (Estável)', direction: 'stable' };
}

function formatMarketMessage(snapshot) {
  const assets = Array.isArray(snapshot?.assets) ? snapshot.assets : [];
  if (assets.length !== 6) throw new Error('Não há seis cotações válidas para montar o boletim.');

  const lines = [
    '📊 *TICO | MERCADO FINANCEIRO*',
    '',
    '🪙 *COTAÇÕES DO MERCADO*',
    'MOEDAS INTERNACIONAIS & CRIPTOMOEDAS',
    '',
  ];

  for (const asset of assets) {
    const variation = formatPercent(asset.change);
    lines.push(
      asset.emoji + ' *' + asset.name + ' (' + asset.symbol + ')*',
      'Cotação: *' + formatBrl(asset.price, asset.precision) + '*',
      'Variação: ' + variation.text,
      'Mín: ' + formatBrl(asset.low, asset.precision) + ' | Máx: ' + formatBrl(asset.high, asset.precision),
      ''
    );
  }

  const updatedAt = new Date(snapshot.fetchedAt);
  const updatedTime = Number.isNaN(updatedAt.getTime())
    ? '—'
    : updatedAt.toLocaleTimeString('pt-BR', {
      timeZone: 'America/Cuiaba',
      hour: '2-digit',
      minute: '2-digit',
    });

  lines.push(
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    (snapshot.stale ? '⚠️ Dados em cache — ' : '🕒 Atualizado às ') + updatedTime + (snapshot.stale ? '' : ' (Cuiabá)'),
    '📈 Moedas: variação do dia | Criptoativos: últimas 24 horas.',
    '_Cotações informativas. Consulte a instituição financeira antes de realizar operações._'
  );

  return lines.join('\n');
}

async function safeReact(sock, jid, msgKey, emoji) {
  if (!msgKey) return;
  try {
    await sock.sendMessage(jid, { react: { text: emoji, key: msgKey } });
  } catch {}
}

async function handleCotacoes(sock, msg, jid) {
  await safeReact(sock, jid, msg?.key, '⏳');
  try {
    const snapshot = await getMarketSnapshot();
    await sock.sendMessage(jid, { text: formatMarketMessage(snapshot) }, msg ? { quoted: msg } : undefined);
    await safeReact(sock, jid, msg?.key, '✅');
  } catch (error) {
    logError('handleCotacoes', error, 'Falha ao consultar o mercado financeiro');
    await safeReact(sock, jid, msg?.key, '❌');
    await sock.sendMessage(jid, {
      text: '❌ Não consegui atualizar as cotações neste momento. Tente novamente mais tarde.',
    }, msg ? { quoted: msg } : undefined);
  }
}

function resetCacheForTests() {
  cachedSnapshot = null;
  cachedAt = 0;
  inFlightRequest = null;
}

module.exports = {
  handleCotacoes,
  _helpers: {
    CACHE_TTL_MS,
    MAX_STALE_MS,
    FX_URL,
    CRYPTO_URL,
    fetchMarketSnapshot,
    getMarketSnapshot,
    formatBrl,
    formatPercent,
    formatMarketMessage,
    resetCacheForTests,
  },
};
