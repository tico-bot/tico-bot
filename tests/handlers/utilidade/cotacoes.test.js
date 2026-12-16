'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const cotacoes = require('../../../src/handlers/utilidade/cotacoes');
const helpers = cotacoes._helpers;

function makeMarketFetch({ fail = false } = {}) {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    if (fail) throw new Error('Falha de rede simulada');
    if (url === helpers.FX_URL) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          USDBRL: { bid: '5.5030', high: '5.5235', low: '5.4835', pctChange: '-0.01' },
          EURBRL: { bid: '6.1303', high: '6.1819', low: '6.1154', pctChange: '-0.79' },
        }),
      };
    }
    if (url === helpers.CRYPTO_URL) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          { id: 'bitcoin', current_price: 426157, high_24h: 426950, low_24h: 417300, price_change_percentage_24h: 1.26 },
          { id: 'ethereum', current_price: 12564.92, high_24h: 12599.84, low_24h: 12424.26, price_change_percentage_24h: 0.97 },
          { id: 'solana', current_price: 502.40, high_24h: 505.10, low_24h: 497, price_change_percentage_24h: 0.36 },
          { id: 'usd-coin', current_price: 5.6273, high_24h: 5.64, low_24h: 5.59, price_change_percentage_24h: 1.38 },
        ],
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetchImpl, calls };
}

test('consulta as seis cotações nas fontes corretas e normaliza todos os valores', async () => {
  const { fetchImpl, calls } = makeMarketFetch();
  const snapshot = await helpers.fetchMarketSnapshot(fetchImpl, new Date('2026-11-30T16:00:00.000Z'));

  assert.equal(calls.length, 2);
  assert.ok(calls.includes(helpers.FX_URL));
  assert.ok(calls.includes(helpers.CRYPTO_URL));
  assert.equal(snapshot.assets.length, 6);
  assert.equal(snapshot.assets[0].price, 5.503);
  assert.equal(snapshot.assets[0].change, -0.01);
  assert.equal(snapshot.assets[2].price, 426157);
  assert.equal(snapshot.assets[5].symbol, 'USDC/BRL');
  assert.equal(snapshot.stale, false);
});

test('monta o boletim do Tico com seis ativos, variações e faixa mínima/máxima sem patinha', async () => {
  const { fetchImpl } = makeMarketFetch();
  const snapshot = await helpers.fetchMarketSnapshot(fetchImpl, new Date('2026-11-30T16:00:00.000Z'));
  const message = helpers.formatMarketMessage(snapshot);

  assert.match(message, /📊 \*TICO \| MERCADO FINANCEIRO\*/);
  assert.match(message, /🪙 \*COTAÇÕES DO MERCADO\*/);
  for (const symbol of ['USD/BRL', 'EUR/BRL', 'BTC/BRL', 'ETH/BRL', 'SOL/BRL', 'USDC/BRL']) {
    assert.ok(message.includes(symbol), 'faltou o ativo ' + symbol);
  }
  assert.match(message, /▼ -0,01% \(Caiu\)/);
  assert.match(message, /▲ \+1,26% \(Subiu\)/);
  assert.match(message, /Mín: R\$\s*.*\s+\| Máx: R\$\s*/);
  assert.match(message, /Atualizado às 13:00 \(Brasília\)/);
  assert.doesNotMatch(message, /🐾/);
});

test('mantém cache de um minuto e usa o último resultado por até quinze minutos em caso de falha', async () => {
  helpers.resetCacheForTests();
  let currentTime = 1_800_000_000_000;
  const now = () => currentTime;
  const good = makeMarketFetch();

  try {
    const first = await helpers.getMarketSnapshot({ fetchImpl: good.fetchImpl, now });
    assert.equal(first.cached, false);
    assert.equal(good.calls.length, 2);

    currentTime += 30_000;
    const cached = await helpers.getMarketSnapshot({ fetchImpl: async () => { throw new Error('não deveria consultar'); }, now });
    assert.equal(cached.cached, true);
    assert.equal(good.calls.length, 2);

    currentTime += 40_000;
    const stale = await helpers.getMarketSnapshot({ fetchImpl: async () => { throw new Error('rede indisponível'); }, now, forceRefresh: true });
    assert.equal(stale.stale, true);
    assert.equal(stale.assets.length, 6);
  } finally {
    helpers.resetCacheForTests();
  }
});

test('recusa respostas incompletas para não apresentar cotações inventadas ou inválidas', async () => {
  const invalidFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({}),
  });
  await assert.rejects(
    helpers.fetchMarketSnapshot(invalidFetch),
    /não retornou|inválida/i
  );
});

test('o comando moedas está exportado, roteado e listado no menu de utilidades', () => {
  const utilidade = require('../../../src/handlers/utilidade/index');
  assert.equal(typeof utilidade.handleCotacoes, 'function');

  const routerSource = fs.readFileSync(path.resolve(__dirname, '../../../src/router.js'), 'utf8');
  assert.match(routerSource, /matchCmd\(cmdWord, 'moedas'\)[\s\S]{0,140}handleCotacoes/);

  const menuSource = fs.readFileSync(path.resolve(__dirname, '../../../src/handlers/menus/utilidades.js'), 'utf8');
  assert.match(menuSource, /moedas — cotações do dólar, euro e criptomoedas/);
});
