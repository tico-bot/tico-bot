'use strict';

let _logger = console;

function setLogger(loggerInstance) {
  if (loggerInstance && typeof loggerInstance.info === 'function') {
    _logger = loggerInstance;
  }
}

// warn/error deste módulo NUNCA passam pelo logger injetado (que pode
// estar em modo 'silent', como o pino em bot.js). São falhas reais de
// download (yt-dlp/ffmpeg) — se forem silenciadas, o sintoma vira "o bot
// diz que não encontrou" sem nenhuma pista de por quê. info() continua
// respeitando o logger injetado, para não voltar a poluir o console
// com o volume normal de logs de progresso.
const log = {
  info:  (...a) => _logger.info ? _logger.info(...a) : console.log(...a),
  warn:  (...a) => console.warn(...a),
  error: (...a) => console.error(...a),
};

function getLogger() {
  return _logger;
}

module.exports = { getLogger, setLogger, log };
