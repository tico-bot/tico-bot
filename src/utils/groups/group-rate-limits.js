'use strict';

const DEFAULT_CLEANUP_INTERVAL_MS = 60_000;
const DEFAULT_SLOW_RETENTION_MS = 60 * 60 * 1000;
const DEFAULT_MAX_TRACKED = 20_000;
const DEFAULT_FLOOD_ACTION_COOLDOWN_MS = 30_000;

function criarChaveRateLimit(idGrupo, idUsuario) {
  if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) return null;
  if (typeof idUsuario !== 'string' || !idUsuario.trim()) return null;
  return JSON.stringify([idGrupo, idUsuario.trim()]);
}

/**
 * Escolhe uma identidade estável para limitar PN/LID como a mesma pessoa.
 * O PN informado pelo Baileys tem prioridade sobre o LID.
 */
function escolherChaveParticipante(userJid, alternateJids = [], normalizar = value => value) {
  const valores = [userJid, ...(Array.isArray(alternateJids) ? alternateJids : [alternateJids])]
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => normalizar(value))
    .filter(value => typeof value === 'string' && value.trim());

  const unicos = [...new Set(valores)];
  return unicos.find(value => value.endsWith('@s.whatsapp.net'))
    || unicos.find(value => value.endsWith('@lid'))
    || unicos[0]
    || null;
}

function avaliarResultadoRemocaoGrupo(resposta, alvoJid, normalizar = value => value) {
  const entradas = Array.isArray(resposta)
    ? resposta
    : resposta && typeof resposta === 'object' ? [resposta] : [];
  const alvo = typeof alvoJid === 'string' ? normalizar(alvoJid) : null;

  const registro = entradas.find(item =>
    [item?.jid, item?.id, item?.participant]
      .filter(value => typeof value === 'string')
      .some(value => normalizar(value) === alvo)
  ) || (entradas.length === 1 ? entradas[0] : null);

  const status = registro?.status == null ? null : Number(registro.status);
  return {
    confirmado: status === 200,
    status: registro?.status ?? null,
  };
}

function criarEstadoRateLimitGrupo({
  now = Date.now,
  cleanupIntervalMs = DEFAULT_CLEANUP_INTERVAL_MS,
  slowRetentionMs = DEFAULT_SLOW_RETENTION_MS,
  maxTracked = DEFAULT_MAX_TRACKED,
  actionCooldownMs = DEFAULT_FLOOD_ACTION_COOLDOWN_MS,
} = {}) {
  const slowLast = new Map();
  const floodWindows = new Map();
  const floodActions = new Map();
  let lastCleanupAt = 0;

  const lerAgora = () => {
    const timestamp = Number(now());
    return Number.isFinite(timestamp) ? timestamp : Date.now();
  };

  function removerMaisAntigos(map, limite) {
    if (map.size <= limite) return;
    const ordenados = [...map.entries()].sort((a, b) => {
      const tempoA = Number(a[1]?.lastSeen ?? a[1]?.lastAt ?? a[1] ?? 0);
      const tempoB = Number(b[1]?.lastSeen ?? b[1]?.lastAt ?? b[1] ?? 0);
      return tempoA - tempoB;
    });
    const quantidade = map.size - limite;
    for (let i = 0; i < quantidade; i += 1) map.delete(ordenados[i][0]);
  }

  function limparExpirados(force = false) {
    const agora = lerAgora();
    if (!force && agora - lastCleanupAt < cleanupIntervalMs) return;
    lastCleanupAt = agora;

    for (const [key, lastAt] of slowLast) {
      if (!Number.isFinite(lastAt) || agora < lastAt || agora - lastAt >= slowRetentionMs) {
        slowLast.delete(key);
      }
    }

    for (const [key, state] of floodWindows) {
      const recentes = state.timestamps.filter(timestamp =>
        Number.isFinite(timestamp) && timestamp <= agora && agora - timestamp < state.windowMs
      );
      if (!recentes.length) floodWindows.delete(key);
      else floodWindows.set(key, {
        timestamps: recentes,
        windowMs: state.windowMs,
        lastSeen: agora,
      });
    }

    for (const [key, expiresAt] of floodActions) {
      if (!Number.isFinite(expiresAt) || expiresAt <= agora) floodActions.delete(key);
    }

    removerMaisAntigos(slowLast, maxTracked);
    removerMaisAntigos(floodWindows, maxTracked);
    removerMaisAntigos(floodActions, maxTracked);
  }

  function verificarSlowMode(idGrupo, idUsuario, intervaloMs) {
    const key = criarChaveRateLimit(idGrupo, idUsuario);
    const intervalo = Number(intervaloMs);
    if (!key || !Number.isFinite(intervalo) || intervalo <= 0) {
      return { permitido: true, restanteMs: 0 };
    }

    limparExpirados();
    const agora = lerAgora();
    const ultimo = slowLast.get(key);

    if (Number.isFinite(ultimo) && agora >= ultimo) {
      const decorrido = agora - ultimo;
      if (decorrido < intervalo) {
        return {
          permitido: false,
          restanteMs: Math.max(0, intervalo - decorrido),
        };
      }
    }

    // Grava somente mensagens aceitas; tentativas barradas não prolongam o bloqueio.
    slowLast.set(key, agora);
    removerMaisAntigos(slowLast, maxTracked);
    return { permitido: true, restanteMs: 0 };
  }

  function verificarAntiFlood(idGrupo, idUsuario, limite, janelaMs) {
    const key = criarChaveRateLimit(idGrupo, idUsuario);
    const qtd = Number(limite);
    const janela = Number(janelaMs);
    if (!key || !Number.isSafeInteger(qtd) || qtd < 1 ||
        !Number.isSafeInteger(janela) || janela <= 0) {
      return { excedido: false, quantidade: 0, restanteMs: 0 };
    }

    limparExpirados();
    const agora = lerAgora();
    const anterior = floodWindows.get(key);
    const timestamps = (anterior?.timestamps || []).filter(timestamp =>
      Number.isFinite(timestamp) && timestamp <= agora && agora - timestamp < janela
    );
    timestamps.push(agora);

    // Só precisamos guardar limite + 1 eventos recentes para decidir se há excesso.
    const relevantes = timestamps.slice(-(qtd + 1));
    floodWindows.set(key, {
      timestamps: relevantes,
      windowMs: janela,
      lastSeen: agora,
    });
    removerMaisAntigos(floodWindows, maxTracked);

    const excedido = relevantes.length > qtd;
    return {
      excedido,
      quantidade: relevantes.length,
      restanteMs: excedido
        ? Math.max(0, janela - (agora - relevantes[0]))
        : 0,
    };
  }

  function reivindicarAcaoAntiFlood(idGrupo, idUsuario, cooldownMs = actionCooldownMs) {
    const key = criarChaveRateLimit(idGrupo, idUsuario);
    if (!key) return false;

    limparExpirados();
    const agora = lerAgora();
    const bloqueadoAte = floodActions.get(key) || 0;
    if (agora < bloqueadoAte) return false;

    const cooldown = Number.isFinite(cooldownMs) && cooldownMs > 0
      ? cooldownMs
      : actionCooldownMs;
    floodActions.set(key, agora + cooldown);
    removerMaisAntigos(floodActions, maxTracked);
    return true;
  }

  function limparMapGrupo(map, idGrupo) {
    if (typeof idGrupo !== 'string') return;
    const prefixo = `["${idGrupo}",`;
    for (const key of map.keys()) {
      if (key.startsWith(prefixo)) map.delete(key);
    }
  }

  function limparSlowModeGrupo(idGrupo) {
    limparMapGrupo(slowLast, idGrupo);
  }

  function limparAntiFloodGrupo(idGrupo) {
    limparMapGrupo(floodWindows, idGrupo);
    limparMapGrupo(floodActions, idGrupo);
  }

  function limparGrupo(idGrupo) {
    limparSlowModeGrupo(idGrupo);
    limparAntiFloodGrupo(idGrupo);
  }

  function limparParticipante(idGrupo, idUsuario) {
    const key = criarChaveRateLimit(idGrupo, idUsuario);
    if (!key) return;
    slowLast.delete(key);
    floodWindows.delete(key);
    floodActions.delete(key);
  }

  return {
    verificarSlowMode,
    verificarAntiFlood,
    reivindicarAcaoAntiFlood,
    limparExpirados,
    limparGrupo,
    limparSlowModeGrupo,
    limparAntiFloodGrupo,
    limparParticipante,
    slowLast,
    floodWindows,
    floodActions,
  };
}

module.exports = {
  criarChaveRateLimit,
  escolherChaveParticipante,
  avaliarResultadoRemocaoGrupo,
  criarEstadoRateLimitGrupo,
  DEFAULT_CLEANUP_INTERVAL_MS,
  DEFAULT_SLOW_RETENTION_MS,
  DEFAULT_MAX_TRACKED,
  DEFAULT_FLOOD_ACTION_COOLDOWN_MS,
};
