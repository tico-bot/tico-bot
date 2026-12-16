'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAsyncTtlCache } = require('../../src/services/tico-cache');

test('reutiliza o valor até o TTL expirar e depois consulta novamente', async () => {
  let now = 1_000;
  let calls = 0;
  const cache = createAsyncTtlCache({ ttlMs: 100, now: () => now });
  const load = async () => ({ revision: ++calls });

  assert.deepEqual(await cache.getOrLoad('grupo', load), { revision: 1 });
  assert.deepEqual(await cache.getOrLoad('grupo', load), { revision: 1 });
  assert.equal(calls, 1);

  now += 100;
  assert.deepEqual(await cache.getOrLoad('grupo', load), { revision: 2 });
  assert.equal(calls, 2);
});

test('deduplica loaders concorrentes para a mesma chave', async () => {
  let calls = 0;
  let release;
  const cache = createAsyncTtlCache();
  const loader = () => {
    calls += 1;
    return new Promise(resolve => { release = resolve; });
  };

  const first = cache.getOrLoad('grupo', loader);
  const second = cache.getOrLoad('grupo', loader);
  await Promise.resolve();
  release('metadata');
  assert.equal(await first, 'metadata');
  assert.equal(await second, 'metadata');
  assert.equal(calls, 1);
});

test('forceRefresh ignora um valor fresco sem duplicar uma consulta já em curso', async () => {
  let calls = 0;
  let release;
  const cache = createAsyncTtlCache();
  await cache.getOrLoad('grupo', async () => 'antigo');

  const refresh = cache.getOrLoad('grupo', () => {
    calls += 1;
    return new Promise(resolve => { release = resolve; });
  }, { forceRefresh: true });
  const concurrent = cache.getOrLoad('grupo', async () => 'não deveria executar', {
    forceRefresh: true,
  });

  await Promise.resolve();
  release('novo');
  assert.equal(await refresh, 'novo');
  assert.equal(await concurrent, 'novo');
  assert.equal(calls, 1);
});

test('invalidação impede que uma consulta antiga sobrescreva o valor actualizado', async () => {
  const releases = [];
  const cache = createAsyncTtlCache();
  const loader = () => new Promise(resolve => releases.push(resolve));

  const outdated = cache.getOrLoad('grupo', loader);
  await Promise.resolve();
  cache.invalidate('grupo');

  const current = cache.getOrLoad('grupo', loader);
  await Promise.resolve();
  releases[1]('actual');
  assert.equal(await current, 'actual');
  releases[0]('obsoleto');
  assert.equal(await outdated, 'obsoleto');

  assert.equal(await cache.getOrLoad('grupo', async () => 'terceira consulta'), 'actual');
});

test('pode devolver o valor anterior quando a actualização falha', async () => {
  const store = new Map([['grupo', { value: 'metadata antiga', fetchedAt: 0 }]]);
  const cache = createAsyncTtlCache({
    cache: store,
    ttlMs: 10,
    now: () => 100,
    staleOnError: true,
  });

  assert.equal(
    await cache.getOrLoad('grupo', async () => { throw new Error('offline'); }),
    'metadata antiga'
  );
  assert.equal(cache.getState('grupo').fresh, false);
});

test('não armazena resultados recusados pela política do consumidor', async () => {
  let calls = 0;
  const cache = createAsyncTtlCache({ shouldCache: value => value !== null });

  assert.equal(await cache.getOrLoad('metadata', async () => {
    calls += 1;
    return null;
  }), null);
  assert.equal(cache.getState('metadata').hasValue, false);

  assert.equal(await cache.getOrLoad('metadata', async () => {
    calls += 1;
    return { id: 'grupo' };
  }).then(value => value.id), 'grupo');
  assert.equal(calls, 2);
});

test('clear invalida consultas pendentes e limpa todas as entradas', async () => {
  let release;
  const cache = createAsyncTtlCache();
  const pending = cache.getOrLoad('pendente', () => new Promise(resolve => { release = resolve; }));
  await Promise.resolve();
  assert.equal(await cache.getOrLoad('armazenado', async () => 'valor'), 'valor');

  assert.equal(cache.size, 1);
  assert.equal(cache.clear(), 1);
  release('antigo');
  assert.equal(await pending, 'antigo');
  assert.equal(await cache.getOrLoad('pendente', async () => 'actual'), 'actual');
  assert.equal(cache.size, 1);
});
