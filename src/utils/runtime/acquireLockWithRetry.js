'use strict';

const { isMongoQuotaError } = require('./mongo-storage-errors');

/**
 * Mantém a instância nova aguardando o lock até a instância antiga encerrar.
 * O Render pode manter a versão antiga ativa por cerca de 60s após a nova
 * ficar pronta; desistir após 30s deixa a nova versão sem conexão ao WhatsApp.
 */
async function acquireLockWithRetry({
  acquireLock,
  getLockInfo,
  delayMs = 5000,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
  log = console.log,
  logError = console.error,
}) {
  if (typeof acquireLock !== 'function') {
    throw new TypeError('acquireLock precisa ser uma função.');
  }

  while (true) {
    try {
      if (await acquireLock()) return true;
    } catch (err) {
      // Uma quota bloqueada não é uma disputa por sessão. Aguarde sem
      // insistir em gravações e sem iniciar o WhatsApp sem exclusividade.
      if (isMongoQuotaError(err)) {
        const quotaDelay = Math.max(delayMs, 60_000);
        logError('⚠️ MongoDB sem espaço: gravações bloqueadas; WhatsApp aguarda liberação de quota.');
        await wait(quotaDelay);
        continue;
      }
      logError('⚠️ Erro ao tentar adquirir o lock do WhatsApp:', err?.message || err);
      await wait(delayMs);
      continue;
    }

    let ownerDescription = '';
    if (typeof getLockInfo === 'function') {
      try {
        const info = await getLockInfo();
        if (info?.hostname) {
          const heartbeatAt = info.heartbeatAt ? new Date(info.heartbeatAt).getTime() : NaN;
          const heartbeatAge = Number.isFinite(heartbeatAt)
            ? `; último heartbeat há ${Math.max(0, Math.floor((Date.now() - heartbeatAt) / 1000))}s`
            : '';
          ownerDescription = ` (instância responsável: ${info.hostname}${heartbeatAge})`;
        }
      } catch (err) {
        logError('⚠️ Não foi possível identificar a instância que mantém o lock:', err?.message || err);
      }
    }

    log(`⏳ Outra instância ainda controla o WhatsApp${ownerDescription}; nova tentativa em ${Math.ceil(delayMs / 1000)}s.`);
    await wait(delayMs);
  }
}

module.exports = { acquireLockWithRetry };
