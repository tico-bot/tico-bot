'use strict';

/**
 * Lifecycle hooks for the Tico process.
 *
 * The Runtime owns process-level guards and graceful signal handling.
 * Domain-specific cleanup is supplied by the composition root.
 */
function registerProcessGuards({
  processRef = process,
  saveData = () => {},
  releaseLock = async () => {},
  gracefulShutdown = null,
  logger = console,
} = {}) {
  const onUnhandledRejection = reason => {
    logger.error('[Process] unhandledRejection capturado:', reason?.stack || reason?.message || reason);
  };
  const onUncaughtException = error => {
    logger.error('[Process] uncaughtException capturado:', error?.stack || error?.message || error);
  };

  let shutdownPromise = null;
  const onSignal = signal => {
    if (shutdownPromise) return shutdownPromise;

    shutdownPromise = (async () => {
      let exitCode = 0;
      try {
        if (typeof gracefulShutdown === 'function') {
          await gracefulShutdown(signal);
        } else {
          await saveData();
          await releaseLock();
        }
      } catch (error) {
        exitCode = 1;
        logger.error('[Process] Falha durante o encerramento gracioso:', error?.stack || error?.message || error);
        try { await saveData(); } catch (saveError) {
          logger.error('[Process] Falha ao persistir dados no encerramento:', saveError?.message || saveError);
        }
        try { await releaseLock(); } catch (lockError) {
          logger.error('[Process] Falha ao liberar o lock no encerramento:', lockError?.message || lockError);
        }
      }
      processRef.exit(exitCode);
    })();

    return shutdownPromise;
  };

  processRef.on('unhandledRejection', onUnhandledRejection);
  processRef.on('uncaughtException', onUncaughtException);
  processRef.on('SIGINT', onSignal);
  processRef.on('SIGTERM', onSignal);

  let disposed = false;
  return function disposeProcessGuards() {
    if (disposed) return false;
    disposed = true;
    processRef.off?.('unhandledRejection', onUnhandledRejection);
    processRef.off?.('uncaughtException', onUncaughtException);
    processRef.off?.('SIGINT', onSignal);
    processRef.off?.('SIGTERM', onSignal);
    return true;
  };
}

function createFatalShutdown({
  getSocket = () => null,
  setSocket = () => {},
  releaseLock = async () => {},
  processRef = process,
  setTimeoutFn = setTimeout,
  beforeExit = async () => {},
  logger = console,
} = {}) {
  let shuttingDown = false;

  function shutdown(reason, error = null) {
    if (shuttingDown) return false;
    shuttingDown = true;

    logger.error(
      '[AuthState/Lock] Encerramento preventivo: ' + String(reason || 'motivo não informado'),
      error?.stack || error?.message || '',
    );

    const socket = getSocket();
    setSocket(null);

    try {
      socket?.end?.(new Error('Tico encerrado para proteger a sessão Signal: ' + String(reason || 'falha de estado')));
    } catch (closeError) {
      logger.error('[AuthState/Lock] Falha ao fechar o socket:', closeError?.message || closeError);
    }

    // Allow Baileys to close before releasing shared runtime resources and the lock.
    setTimeoutFn(async () => {
      try {
        await beforeExit();
      } catch (cleanupError) {
        logger.error('[AuthState/Lock] Falha ao limpar recursos antes do encerramento:', cleanupError?.message || cleanupError);
      }
      try {
        await releaseLock();
      } catch (lockError) {
        logger.error('[AuthState/Lock] Falha ao liberar o lock:', lockError?.message || lockError);
      }
      processRef.exit(1);
    }, 300);

    return true;
  }

  return {
    shutdown,
    isShuttingDown: () => shuttingDown,
  };
}

module.exports = {
  registerProcessGuards,
  createFatalShutdown,
};
