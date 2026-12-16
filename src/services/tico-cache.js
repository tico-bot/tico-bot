'use strict';

/**
 * Cache assíncrono com TTL, deduplicação de consultas simultâneas e invalidação
 * segura. As regras específicas de cada domínio (por exemplo, rate limit do
 * WhatsApp) permanecem nos respectivos adaptadores.
 */
function createAsyncTtlCache(options = {}) {
  const ttlMs = Math.max(1, Number(options.ttlMs) || 60_000);
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const resolveCache = typeof options.getCache === 'function'
    ? options.getCache
    : () => options.cache instanceof Map ? options.cache : defaultCache;
  const defaultCache = new Map();
  const pending = new Map();
  const generations = new Map();

  const readValue = typeof options.readValue === 'function'
    ? options.readValue
    : entry => entry?.value;
  const readTimestamp = typeof options.readTimestamp === 'function'
    ? options.readTimestamp
    : entry => entry?.fetchedAt;
  const createEntry = typeof options.createEntry === 'function'
    ? options.createEntry
    : (value, fetchedAt) => ({ value, fetchedAt });
  const onError = typeof options.onError === 'function' ? options.onError : null;
  const shouldCache = typeof options.shouldCache === 'function' ? options.shouldCache : () => true;
  const defaultStaleOnError = options.staleOnError === true;

  function getStore() {
    const store = resolveCache();
    if (!(store instanceof Map)) {
      throw new TypeError('Tico Cache precisa de um armazenamento Map.');
    }
    return store;
  }

  function isFresh(entry, timestamp = now()) {
    const fetchedAt = Number(readTimestamp(entry));
    return Number.isFinite(fetchedAt) && timestamp - fetchedAt < ttlMs;
  }

  function getOrLoad(key, loader, requestOptions = {}) {
    if (typeof loader !== 'function') {
      return Promise.reject(new TypeError('Tico Cache exige uma função loader.'));
    }

    const store = getStore();
    const currentEntry = store.get(key);
    const hasEntry = store.has(key);
    const forceRefresh = requestOptions.forceRefresh === true;

    if (!forceRefresh && hasEntry && isFresh(currentEntry)) {
      return Promise.resolve(readValue(currentEntry));
    }

    const generation = generations.get(key) || 0;
    const active = pending.get(key);
    if (active && active.generation === generation) return active.promise;

    const staleOnError = requestOptions.staleOnError === undefined
      ? defaultStaleOnError
      : requestOptions.staleOnError === true;

    const promise = Promise.resolve()
      .then(loader)
      .then(value => {
        if ((generations.get(key) || 0) === generation && shouldCache(value, key)) {
          getStore().set(key, createEntry(value, now()));
        }
        return value;
      })
      .catch(error => {
        if (onError) {
          try {
            onError({ key, error });
          } catch {}
        }

        const stillCurrent = (generations.get(key) || 0) === generation;
        if (staleOnError && hasEntry && stillCurrent) {
          return readValue(currentEntry);
        }
        throw error;
      })
      .finally(() => {
        if (pending.get(key)?.promise === promise) pending.delete(key);
      });

    pending.set(key, { generation, promise });
    return promise;
  }

  function invalidate(key) {
    const store = getStore();
    const removed = store.delete(key);
    const hadPending = pending.has(key);
    if (removed || hadPending) {
      generations.set(key, (generations.get(key) || 0) + 1);
      pending.delete(key);
    }
    return removed;
  }

  function clear() {
    const store = getStore();
    const keys = new Set([...store.keys(), ...pending.keys()]);
    for (const key of keys) {
      generations.set(key, (generations.get(key) || 0) + 1);
    }
    const removed = store.size;
    store.clear();
    pending.clear();
    return removed;
  }

  function getState(key) {
    const store = getStore();
    const entry = store.get(key);
    const exists = store.has(key);
    return {
      hasValue: exists,
      fresh: exists && isFresh(entry),
      inFlight: pending.has(key),
      expiresAt: exists ? Number(readTimestamp(entry)) + ttlMs : null,
    };
  }

  return Object.freeze({
    getOrLoad,
    invalidate,
    clear,
    getState,
    get size() {
      return getStore().size;
    },
  });
}

module.exports = { createAsyncTtlCache };
