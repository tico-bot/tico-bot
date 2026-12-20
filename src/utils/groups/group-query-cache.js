'use strict';

const sockets = new WeakMap();

const DEFAULTS = Object.freeze({
  cacheTtlMs: 60_000,
  staleTtlMs: 10 * 60_000,
  baseCooldownMs: 60_000,
  maxCooldownMs: 5 * 60_000,
});

function isRateLimitError(error) {
  const text = [
    error?.message,
    error?.code,
    error?.data?.tag,
    error?.output?.payload?.message,
    error?.output?.payload?.error,
  ].filter(Boolean).join(' ').toLowerCase();

  return /rate[-_\s]?overlimit|rate.?limit|too many requests|http.?429/.test(text);
}

function createCooldownError(state, now) {
  const retryAfterMs = Math.max(1, state.blockedUntil - now);
  const error = new Error(`O WhatsApp está limitando consultas de grupos. Nova tentativa em ${Math.ceil(retryAfterMs / 1000)}s.`);
  error.code = 'WHATSAPP_RATE_LIMIT_COOLDOWN';
  error.retryAfterMs = retryAfterMs;
  return error;
}

function installGroupQueryCache(sock, options = {}) {
  if (!sock || typeof sock !== 'object' || typeof sock.groupFetchAllParticipating !== 'function') {
    return null;
  }

  const installed = sockets.get(sock);
  if (installed) return installed;

  const now = typeof options.now === 'function' ? options.now : Date.now;
  const cacheTtlMs = Math.max(1, Number(options.cacheTtlMs) || DEFAULTS.cacheTtlMs);
  const staleTtlMs = Math.max(cacheTtlMs, Number(options.staleTtlMs) || DEFAULTS.staleTtlMs);
  const baseCooldownMs = Math.max(1, Number(options.baseCooldownMs) || DEFAULTS.baseCooldownMs);
  const maxCooldownMs = Math.max(baseCooldownMs, Number(options.maxCooldownMs) || DEFAULTS.maxCooldownMs);
  const onRateLimit = typeof options.onRateLimit === 'function'
    ? options.onRateLimit
    : ({ failures, cooldownMs, error }) => {
      const reason = String(error?.message || error || 'rate limit')
        .replace(/[\r\n\t]+/g, ' ')
        .slice(0, 160);
      console.warn(`[GroupQueryCache] WhatsApp limitou a consulta de grupos; bloqueio de ${Math.ceil(cooldownMs / 1000)}s (falha ${failures}): ${reason}`);
    };

  const original = sock.groupFetchAllParticipating.bind(sock);
  const state = {
    original,
    value: undefined,
    fetchedAt: 0,
    expiresAt: 0,
    pending: null,
    blockedUntil: 0,
    failures: 0,
    generation: 0,
  };

  const cachedFetch = (...args) => {
    const currentTime = now();

    if (state.value !== undefined && currentTime < state.expiresAt) {
      return Promise.resolve(state.value);
    }

    if (state.pending) return state.pending;

    if (state.blockedUntil > currentTime) {
      if (state.value !== undefined && currentTime - state.fetchedAt <= staleTtlMs) {
        return Promise.resolve(state.value);
      }
      return Promise.reject(createCooldownError(state, currentTime));
    }

    const generation = state.generation;
    const pending = Promise.resolve()
      .then(() => original(...args))
      .then(groups => {
        const result = groups && typeof groups === 'object' ? groups : {};
        if (generation === state.generation) {
          state.value = result;
          state.fetchedAt = now();
          state.expiresAt = state.fetchedAt + cacheTtlMs;
          state.blockedUntil = 0;
          state.failures = 0;
        }
        return result;
      })
      .catch(error => {
        if (isRateLimitError(error) && generation === state.generation) {
          state.failures += 1;
          const cooldownMs = Math.min(
            maxCooldownMs,
            baseCooldownMs * (2 ** Math.min(state.failures - 1, 10)),
          );
          state.blockedUntil = now() + cooldownMs;

          try {
            onRateLimit({ failures: state.failures, cooldownMs, error });
          } catch {}

          if (state.value !== undefined && now() - state.fetchedAt <= staleTtlMs) {
            return state.value;
          }
        }
        throw error;
      })
      .finally(() => {
        if (state.pending === pending) state.pending = null;
      });

    state.pending = pending;
    return pending;
  };

  try {
    sock.groupFetchAllParticipating = cachedFetch;
  } catch (error) {
    return null;
  }

  sockets.set(sock, state);
  return state;
}

function invalidateGroupQueryCache(sock, options = {}) {
  const state = sock && sockets.get(sock);
  if (!state) return false;

  state.generation += 1;
  state.value = undefined;
  state.fetchedAt = 0;
  state.expiresAt = 0;
  if (options.preserveCooldown !== true) {
    state.blockedUntil = 0;
    state.failures = 0;
  }
  return true;
}

function getGroupQueryCacheState(sock) {
  const state = sock && sockets.get(sock);
  if (!state) return null;

  return {
    hasValue: state.value !== undefined,
    fetchedAt: state.fetchedAt,
    expiresAt: state.expiresAt,
    blockedUntil: state.blockedUntil,
    failures: state.failures,
    inFlight: Boolean(state.pending),
  };
}

module.exports = {
  DEFAULTS,
  isRateLimitError,
  installGroupQueryCache,
  invalidateGroupQueryCache,
  getGroupQueryCacheState,
};
