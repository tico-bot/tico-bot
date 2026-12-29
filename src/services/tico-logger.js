'use strict';

const NOISE_FRAGMENTS = Object.freeze([
  'Closing open session',
  'Closing session:',
  'SessionEntry',
  '_chains',
  'registrationId',
  'currentRatchet',
  'indexInfo',
  'ephemeralKeyPair',
  'lastRemoteEphemeralKey',
  'previousCounter',
  'rootKey',
  'baseKey',
  'remoteIdentityKey',
  'Bad MAC',
  'MessageCounterError',
  'Failed to decrypt',
  'chainKey',
  'chainType',
  'messageKeys',
  'pubKey',
  'privKey',
  'Over 2000 messages into the future',
  'Session error',
]);

const CONSOLE_LEVELS = Object.freeze(['log', 'info', 'warn', 'error']);
const { isMongoQuotaError } = require('../utils/runtime/mongo-storage-errors');
const MAX_PENDING_LOGS = 64;
const LOG_FAILURE_COOLDOWN_MS = 30_000;
const QUOTA_COOLDOWN_MS = 300_000;

// Diagnósticos de transporte e ciclos ociosos continuam no console, mas não
// devem consumir a quota de persistência destinada aos eventos operacionais.
function isConsoleOnlyDiagnostic(level, message) {
  if (level !== 'info' && level !== 'log') return false;
  return /^\[Messages\] (?:upsert recebido|append histórico ignorado|Mensagem duplicada ignorada|Encaminhando ao roteador)/u.test(message)
    || (/^\[Router\] Mensagem interpretada/u.test(message) && /\bcomando=none\b/u.test(message))
    || /^\[Router\] (?:Mensagem privada\/grupo ignorada|Mensagem duplicada ignorada|Mensagem privada chegou ao fim)/u.test(message)
    || /^\[PetScheduler\] (?:Nenhum grupo ativo|Pausa noturna ativa|Ciclo iniciado|Ciclo concluído|.*próximo spawn em)/u.test(message);
}

function formatErrorDetails(error) {
  if (error?.stack && typeof error.stack === 'string') return error.stack;
  if (error?.message && typeof error.message === 'string') {
    return `${error.name || 'Error'}: ${error.message}`;
  }
  if (error === null || error === undefined) return String(error);

  try {
    const serialized = JSON.stringify(error);
    return serialized && serialized !== '{}' ? serialized : String(error);
  } catch {
    return String(error);
  }
}

function logError(scope, error, context = '') {
  const label = String(scope || 'Erro').trim().replace(/[\r\n\[\]]/g, '');
  const detail = formatErrorDetails(error);
  const prefix = context ? `${context}: ` : '';
  console.error(`[${label}] ${prefix}${detail}`);
}

function isNoiseLog(...args) {
  try {
    // Logs operacionais com escopo explícito nunca são descartados só porque
    // a stack ou um objeto secundário contém termos internos do protocolo.
    if (args.some(value => typeof value === 'string' && /^\[[^\]]+\]/.test(value))) {
      return false;
    }

    for (const value of args) {
      if (value && typeof value === 'object') {
        const keys = Object.keys(value);
        if (keys.some(key => NOISE_FRAGMENTS.includes(key))) return true;
        const constructorName = value?.constructor?.name || '';
        if (constructorName === 'SessionEntry' ||
            NOISE_FRAGMENTS.some(fragment => constructorName.includes(fragment))) {
          return true;
        }
      }
    }

    const combined = args.map(value => {
      try {
        return typeof value === 'object' ? JSON.stringify(value) : String(value);
      } catch {
        return '';
      }
    }).join(' ');

    return NOISE_FRAGMENTS.some(fragment => combined.includes(fragment));
  } catch {
    return false;
  }
}

function serializeLogArguments(args) {
  return args.map(value => {
    if (value instanceof Error) return value.stack || value.message;
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }).join(' ').slice(0, 2000);
}

function redactLogMessage(value) {
  return String(value)
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:token|key|secret|password)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[EMAIL]')
    .replace(/\+?\d{10,15}/g, '[TELEFONE]');
}

/**
 * Cria o logger operacional usado pelo Tico Runtime.
 *
 * A instalação do interceptador é explícita para que testes e serviços
 * auxiliares possam utilizar as funções sem alterar o console global.
 */
function createBotLogger({
  consoleRef = console,
  mongoose,
  BotLog,
  now = () => new Date(),
  maxMessageLength = 2000,
} = {}) {
  if (!consoleRef || CONSOLE_LEVELS.some(level => typeof consoleRef[level] !== 'function')) {
    throw new TypeError('Tico Logger precisa de um console com log, info, warn e error.');
  }

  const raw = Object.fromEntries(CONSOLE_LEVELS.map(level => [
    level,
    consoleRef[level].bind(consoleRef),
  ]));
  let installed = false;
  let pendingWrites = 0;
  let storageRetryAt = 0;

  function reportPersistenceFailure(error) {
    const time = now().getTime();
    const until = time + (isMongoQuotaError(error) ? QUOTA_COOLDOWN_MS : LOG_FAILURE_COOLDOWN_MS);
    const wasCooling = storageRetryAt > time;
    storageRetryAt = Math.max(storageRetryAt, until);
    if (!wasCooling) {
      raw.error('[BotLog] Persistência de logs temporariamente suspensa:',
        isMongoQuotaError(error) ? 'quota de armazenamento MongoDB atingida' : redactLogMessage(error?.message || error));
    }
  }

  function persistLog(level, args) {
    try {
      if (mongoose?.connection?.readyState !== 1 || !BotLog?.create) return false;
      if (pendingWrites >= MAX_PENDING_LOGS || now().getTime() < storageRetryAt) return false;

      const mensagem = redactLogMessage(
        serializeLogArguments(args).slice(0, maxMessageLength)
      );
      if (isConsoleOnlyDiagnostic(level, mensagem)) return false;
      const prefixo = mensagem.startsWith('[')
        ? mensagem.split(']')[0].slice(1, 33)
        : '';
      const ehComando =
        ['comando', 'command', 'executou', 'executando']
          .some(term => mensagem.toLowerCase().includes(term)) ||
        ['!', '/', '.'].includes(mensagem.trim()[0]);
      const tipo = level === 'error'
        ? 'erro'
        : level === 'warn'
          ? 'warn'
          : ehComando
            ? 'cmd'
            : 'info';

      pendingWrites++;
      let result;
      try {
        result = BotLog.create({
          tipo,
          mensagem,
          comando: ehComando ? mensagem.slice(0, 180) : null,
          origem: prefixo || 'bot',
          timestamp: now(),
        });
      } catch (error) {
        pendingWrites--;
        reportPersistenceFailure(error);
        return false;
      }

      Promise.resolve(result).catch(reportPersistenceFailure).finally(() => {
        pendingWrites--;
      });
      return true;
    } catch (error) {
      raw.error('[BotLog] Falha ao preparar registro:', error?.message || error);
      return false;
    }
  }

  function emit(level, args) {
    if (isNoiseLog(...args)) return false;

    const outputLevel = level === 'info' ? 'log' : level;
    raw[outputLevel](...args);
    persistLog(level, args);
    return true;
  }

  function install() {
    if (installed) return false;

    consoleRef.log = (...args) => emit('info', args);
    consoleRef.info = (...args) => emit('info', args);
    consoleRef.warn = (...args) => emit('warn', args);
    consoleRef.error = (...args) => emit('error', args);
    installed = true;
    return true;
  }

  function restore() {
    if (!installed) return false;

    for (const level of CONSOLE_LEVELS) {
      consoleRef[level] = raw[level];
    }
    installed = false;
    return true;
  }

  return {
    install,
    restore,
    persistLog,
    isNoise: isNoiseLog,
    raw,
    get installed() {
      return installed;
    },
  };
}

module.exports = {
  NOISE_FRAGMENTS,
  formatErrorDetails,
  logError,
  isNoiseLog,
  serializeLogArguments,
  redactLogMessage,
  createBotLogger,
};
