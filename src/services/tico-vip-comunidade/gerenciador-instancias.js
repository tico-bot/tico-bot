'use strict';

const { fork } = require('node:child_process');
const {
  HEALTH_MESSAGE,
  DEFAULT_HEARTBEAT_TIMEOUT_MS,
  DEFAULT_STARTUP_GRACE_MS,
  DEFAULT_RESTART_BASE_DELAY_MS,
  DEFAULT_RESTART_MAX_DELAY_MS,
  DEFAULT_MAX_RESTARTS,
  DEFAULT_WATCHDOG_INTERVAL_MS,
  buildSecondaryInstanceOptions,
} = require('./configuracao-processo');
const { getSecondaryInstanceId } = require('../../config/tico-runtime-instance');
const { shutdownManagedInstances } = require('./encerrar-instancias');
const {
  attachChildHealthListener,
  refreshSecondaryIdentity,
} = require('./comunicacao-instancias');

function isRunning(child) {
  return Boolean(child && child.exitCode === null && child.signalCode === null);
}

/**
 * Supervisiona processos independentes do Tico. O processo pai recebe
 * heartbeats por IPC, detecta travamentos e reinicia falhas inesperadas com
 * espera exponencial limitada. Um encerramento solicitado nunca é reiniciado.
 */
function createTicoInstanceManager({
  forkProcess = fork,
  env = process.env,
  entryPoint,
  workingDirectory,
  nodeExecutable,
  now = Date.now,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  heartbeatTimeoutMs = DEFAULT_HEARTBEAT_TIMEOUT_MS,
  startupGraceMs = DEFAULT_STARTUP_GRACE_MS,
  restartBaseDelayMs = DEFAULT_RESTART_BASE_DELAY_MS,
  restartMaxDelayMs = DEFAULT_RESTART_MAX_DELAY_MS,
  maxRestarts = DEFAULT_MAX_RESTARTS,
  watchdogIntervalMs = DEFAULT_WATCHDOG_INTERVAL_MS,
  autoWatchdog = true,
  stopTimeoutMs = 15_000,
  killEscalationMs = 5_000,
  logger = console,
} = {}) {
  const instances = new Map();
  let watchdogTimer = null;

  function clearKillTimer(record) {
    if (record.killTimer) {
      clearTimeoutFn(record.killTimer);
      record.killTimer = null;
    }
  }

  function clearRestartTimer(record) {
    if (record.restartTimer) {
      clearTimeoutFn(record.restartTimer);
      record.restartTimer = null;
    }
  }

  function scheduleRestart(record) {
    if (record.desiredState !== 'running' || record.restartTimer) return;

    record.restartCount += 1;
    if (record.restartCount > maxRestarts) {
      record.state = 'failed';
      record.healthStatus = 'restart_limit_reached';
      logger.error?.(
        '[TicoInstances] Limite de reinícios atingido para ' + record.instanceId
      );
      return;
    }

    const exponent = Math.min(record.restartCount - 1, 16);
    const delay = Math.min(restartMaxDelayMs, restartBaseDelayMs * (2 ** exponent));
    record.state = 'restarting';
    record.nextRestartAt = now() + delay;
    record.restartTimer = setTimeoutFn(() => {
      record.restartTimer = null;
      record.nextRestartAt = null;
      if (record.desiredState !== 'running' || instances.get(record.instanceId) !== record) {
        return;
      }
      spawnChild(record);
    }, delay);
    record.restartTimer?.unref?.();
    logger.warn?.(
      '[TicoInstances] ' + record.instanceId +
      ' reiniciará em ' + delay + ' ms (' + record.restartCount + '/' + maxRestarts + ').'
    );
  }

  function handleChildExit(record, child, code, signal) {
    if (record.child !== child) return;
    record.child = null;
    clearKillTimer(record);
    record.lastExitCode = code ?? null;
    record.lastExitSignal = signal ?? null;
    record.lastExitAt = now();
    record.pid = null;

    if (record.healthStatus === 'number_mismatch') {
      record.state = 'failed';
      record.stoppedAt = now();
      return;
    }
    if (record.desiredState !== 'running') {
      record.state = 'stopped';
      record.healthStatus = 'stopped';
      record.stoppedAt = now();
      return;
    }

    record.healthStatus = 'process_exited';
    scheduleRestart(record);
  }

  function spawnChild(record) {
    const spawnConfig = buildSecondaryInstanceOptions({
      instanceId: record.instanceId,
      env,
      entryPoint,
      workingDirectory,
      nodeExecutable,
    });

    let child;
    try {
      child = forkProcess(
        spawnConfig.modulePath,
        spawnConfig.args,
        spawnConfig.options
      );
    } catch (error) {
      record.lastError = error?.message || String(error);
      record.child = null;
      record.pid = null;
      scheduleRestart(record);
      return null;
    }

    if (!child || typeof child.on !== 'function' || typeof child.kill !== 'function') {
      record.lastError = 'O gerenciador não recebeu um processo filho válido.';
      record.child = null;
      record.pid = null;
      scheduleRestart(record);
      return null;
    }

    record.child = child;
    record.pid = child.pid ?? null;
    record.state = 'starting';
    record.healthStatus = 'awaiting_heartbeat';
    record.startedAt = now();
    record.lastHeartbeatAt = null;
    record.lastError = null;
    clearKillTimer(record);

    attachChildHealthListener(child, record, {
      healthMessage: HEALTH_MESSAGE,
      now,
      clearRestartTimer,
      isRunning,
    });

    child.once('exit', (code, signal) => handleChildExit(record, child, code, signal));
    child.once('error', error => {
      if (record.child !== child) return;
      record.lastError = error?.message || String(error);
      handleChildExit(record, child, null, 'child_process_error');
    });

    return child;
  }

  function ensureWatchdog() {
    if (!autoWatchdog || watchdogTimer) return;
    watchdogTimer = setIntervalFn(checkHealth, watchdogIntervalMs);
    watchdogTimer?.unref?.();
  }

  function start(instanceId) {
    const normalizedInstanceId = getSecondaryInstanceId({ TICO_INSTANCE_ID: instanceId });
    const current = instances.get(normalizedInstanceId);
    if (current && current.desiredState === 'running' &&
        ['starting', 'running', 'restarting', 'stopping'].includes(current.state)) {
      return {
        started: false,
        reason: 'ALREADY_RUNNING',
        instanceId: normalizedInstanceId,
        pid: current.pid,
        state: current.state,
      };
    }

    const record = current || {
      instanceId: normalizedInstanceId,
      restartCount: 0,
      lastExitCode: null,
      lastExitSignal: null,
      lastExitAt: null,
      lastHeartbeatAt: null,
      healthStatus: 'starting',
      state: 'starting',
      desiredState: 'running',
      child: null,
      pid: null,
      restartTimer: null,
      killTimer: null,
      nextRestartAt: null,
      lastError: null,
      startedAt: null,
      stoppedAt: null,
    };

    clearRestartTimer(record);
    record.desiredState = 'running';
    record.restartCount = 0;
    record.stoppedAt = null;
    instances.set(normalizedInstanceId, record);
    ensureWatchdog();

    const child = spawnChild(record);
    return {
      started: Boolean(child),
      instanceId: normalizedInstanceId,
      pid: record.pid,
      state: record.state,
      error: record.lastError,
    };
  }

  function stop(instanceId, signal = 'SIGTERM') {
    const normalizedInstanceId = getSecondaryInstanceId({ TICO_INSTANCE_ID: instanceId });
    const record = instances.get(normalizedInstanceId);
    if (!record || record.desiredState !== 'running') {
      return {
        stopped: false,
        reason: 'NOT_RUNNING',
        instanceId: normalizedInstanceId,
      };
    }

    record.desiredState = 'stopped';
    clearRestartTimer(record);
    clearKillTimer(record);
    record.nextRestartAt = null;

    if (!isRunning(record.child)) {
      record.child = null;
      record.pid = null;
      record.state = 'stopped';
      record.healthStatus = 'stopped';
      record.stoppedAt = now();
      return { stopped: true, instanceId: normalizedInstanceId, signal, state: 'stopped' };
    }

    record.state = 'stopping';
    record.healthStatus = 'stopping';
    const child = record.child;
    const requested = child.kill(signal);
    if (requested) {
      record.killTimer = setTimeoutFn(() => {
        record.killTimer = null;
        if (record.child === child && isRunning(child)) {
          try { child.kill('SIGKILL'); } catch {}
        }
      }, stopTimeoutMs);
      record.killTimer?.unref?.();
    } else {
      record.state = 'failed';
      record.healthStatus = 'stop_failed';
    }
    return {
      stopped: Boolean(requested),
      instanceId: normalizedInstanceId,
      signal,
      state: record.state,
    };
  }

  function checkHealth() {
    const currentTime = now();
    const unhealthy = [];

    for (const record of instances.values()) {
      if (record.desiredState !== 'running' ||
          !isRunning(record.child) ||
          record.healthStatus === 'heartbeat_timeout') continue;

      const referenceTime = record.lastHeartbeatAt ?? record.startedAt;
      const allowedDelay = record.lastHeartbeatAt == null
        ? startupGraceMs
        : heartbeatTimeoutMs;

      if (referenceTime == null || currentTime - referenceTime <= allowedDelay) continue;

      record.healthStatus = 'heartbeat_timeout';
      record.lastError = 'A instância não enviou heartbeat dentro do prazo esperado.';
      unhealthy.push(record.instanceId);
      const child = record.child;
      try {
        child.kill('SIGTERM');
        record.killTimer = setTimeoutFn(() => {
          record.killTimer = null;
          if (record.child === child && isRunning(child)) {
            try { child.kill('SIGKILL'); } catch {}
          }
        }, killEscalationMs);
        record.killTimer?.unref?.();
      } catch (error) {
        record.lastError = error?.message || String(error);
      }
    }

    return unhealthy;
  }

  function list() {
    return [...instances.values()].map(record => ({
      instanceId: record.instanceId,
      pid: record.pid,
      state: record.state,
      healthStatus: record.healthStatus,
      restartCount: record.restartCount,
      lastHeartbeatAt: record.lastHeartbeatAt,
      nextRestartAt: record.nextRestartAt,
      lastExitCode: record.lastExitCode,
      lastExitSignal: record.lastExitSignal,
      lastError: record.lastError,
      startedAt: record.startedAt,
      stoppedAt: record.stoppedAt,
      desiredState: record.desiredState,
    }));
  }

  function get(instanceId) {
    const normalizedInstanceId = getSecondaryInstanceId({ TICO_INSTANCE_ID: instanceId });
    const record = instances.get(normalizedInstanceId);
    return record ? list().find(item => item.instanceId === normalizedInstanceId) : null;
  }

  const refreshIdentity = instanceId =>
    refreshSecondaryIdentity(instances, instanceId, isRunning);

  function stopAll(signal = 'SIGTERM') {
    return [...instances.keys()].map(instanceId => stop(instanceId, signal));
  }

  function shutdownAll(options = {}) {
    return shutdownManagedInstances({
      records: instances.values(),
      stop,
      list,
      dispose,
      setTimeoutFn,
      clearTimeoutFn,
      ...options,
    });
  }

  function dispose({ stopInstances = false } = {}) {
    if (watchdogTimer) {
      clearIntervalFn(watchdogTimer);
      watchdogTimer = null;
    }
    if (stopInstances) return stopAll();
    for (const record of instances.values()) {
      clearRestartTimer(record);
      clearKillTimer(record);
    }
    return [];
  }

  return { start, stop, list, get, refreshIdentity, checkHealth, stopAll, shutdownAll, dispose };
}

const managerPadrao = createTicoInstanceManager();

module.exports = {
  HEALTH_MESSAGE,
  DEFAULT_HEARTBEAT_TIMEOUT_MS,
  DEFAULT_STARTUP_GRACE_MS,
  DEFAULT_RESTART_BASE_DELAY_MS,
  DEFAULT_RESTART_MAX_DELAY_MS,
  DEFAULT_MAX_RESTARTS,
  isRunning,
  buildSecondaryInstanceOptions,
  createTicoInstanceManager,
  startSecondaryInstance: managerPadrao.start,
  stopSecondaryInstance: managerPadrao.stop,
  listSecondaryInstances: managerPadrao.list,
  getSecondaryInstanceStatus: managerPadrao.get,
  refreshSecondaryInstanceIdentity: managerPadrao.refreshIdentity,
  checkSecondaryInstanceHealth: managerPadrao.checkHealth,
  stopAllSecondaryInstances: managerPadrao.stopAll,
  shutdownSecondaryInstances: (...args) => managerPadrao.shutdownAll(...args),
  disposeSecondaryInstanceManager: managerPadrao.dispose,
};
