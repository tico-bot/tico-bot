'use strict';

/**
 * Registo central dos ciclos recorrentes do processo.
 *
 * Tarefas de domínio continuam a decidir o que executar; este serviço gere
 * apenas o ciclo de vida dos intervalos, evitando timers órfãos em reconexões.
 */
function createTicoScheduler(timerApi = {}) {
  const setTimeoutFn = timerApi.setTimeout || setTimeout;
  const clearTimeoutFn = timerApi.clearTimeout || clearTimeout;
  const setIntervalFn = timerApi.setInterval || setInterval;
  const clearIntervalFn = timerApi.clearInterval || clearInterval;
  const jobs = new Map();

  function scheduleInterval(name, task, intervalMs, options = {}) {
    const key = String(name || '').trim();
    const delay = Number(intervalMs);
    const initialDelayMs = options.initialDelayMs === undefined
      ? delay
      : Number(options.initialDelayMs);

    if (!key) throw new TypeError('Tico Scheduler exige um nome para a tarefa.');
    if (typeof task !== 'function') throw new TypeError('Tico Scheduler exige uma função para a tarefa.');
    if (!Number.isFinite(delay) || delay < 1) throw new RangeError('O intervalo precisa ser um número positivo.');
    if (!Number.isFinite(initialDelayMs) || initialDelayMs < 0 || initialDelayMs > delay) {
      throw new RangeError('O atraso inicial precisa estar entre zero e o intervalo recorrente.');
    }

    const current = jobs.get(key);
    if (current?.active) return false;

    const job = {
      name: key,
      task,
      intervalMs: delay,
      initialDelayMs,
      active: true,
      running: false,
      timeout: null,
      interval: null,
      preventOverlap: options.preventOverlap !== false,
      unref: options.unref === true,
      onError: typeof options.onError === 'function'
        ? options.onError
        : error => console.error('[Tico Scheduler][' + key + '] Erro:', error?.stack || error?.message || error),
    };
    jobs.set(key, job);

    async function execute() {
      if (!job.active || (job.preventOverlap && job.running)) return;
      job.running = true;
      try {
        await job.task();
      } catch (error) {
        try {
          await job.onError(error, key);
        } catch (loggingError) {
          console.error('[Tico Scheduler][' + key + '] Falha ao tratar erro:', loggingError?.message || loggingError);
        }
      } finally {
        job.running = false;
      }
    }

    function startInterval() {
      if (!job.active || job.interval) return;
      job.interval = setIntervalFn(() => { void execute(); }, job.intervalMs);
      if (job.unref) job.interval?.unref?.();
    }

    if (options.runImmediately === true || job.initialDelayMs === 0) {
      void execute();
    } else if (job.initialDelayMs < job.intervalMs) {
      job.timeout = setTimeoutFn(() => {
        job.timeout = null;
        void execute();
      }, job.initialDelayMs);
      if (job.unref) job.timeout?.unref?.();
    }

    // The recurring cadence starts at registration time. A shorter initial
    // delay adds one early run without shifting the subsequent interval ticks.
    startInterval();

    return true;
  }

  function stop(name) {
    const key = String(name || '').trim();
    const job = jobs.get(key);
    if (!job) return false;

    job.active = false;
    if (job.timeout) clearTimeoutFn(job.timeout);
    if (job.interval) clearIntervalFn(job.interval);
    job.timeout = null;
    job.interval = null;
    jobs.delete(key);
    return true;
  }

  function stopAll() {
    let stopped = 0;
    for (const name of [...jobs.keys()]) {
      if (stop(name)) stopped += 1;
    }
    return stopped;
  }

  function getStatus() {
    return [...jobs.values()].map(job => ({
      name: job.name,
      intervalMs: job.intervalMs,
      initialDelayMs: job.initialDelayMs,
      running: job.running,
      active: job.active,
    }));
  }

  return { scheduleInterval, stop, stopAll, getStatus };
}

const scheduler = createTicoScheduler();

module.exports = {
  createTicoScheduler,
  scheduleInterval: scheduler.scheduleInterval,
  stop: scheduler.stop,
  stopAll: scheduler.stopAll,
  getStatus: scheduler.getStatus,
};
