'use strict';

/**
 * Lifecycle hooks for the Tico process.
 *
 * The Runtime owns process-level guards and fatal shutdown. Socket creation,
 * WhatsApp authentication and domain schedulers remain with the composition
 * root and their respective domains.
 */
function registerProcessGuards({
  processRef = process,
  saveData = () => {},
  releaseLock = async () => {},
  logger = console,
} = {}) {
  const onUnhandledRejection = reason => {
    logger.error('[Process] unhandledRejection capturado:', reason?.stack || reason?.message || reason);
  };
  const onUncaughtException = error => {
    logger.error('[Process] uncaughtException capturado:', error?.stack || error?.message || error);
  };
  const onSignal = async () => {
    saveData();
    await releaseLock();
    processRef.exit();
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

    // Allow Baileys to close before releasing the exclusive instance lock.
    setTimeoutFn(async () => {
      await releaseLock().catch(() => {});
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
