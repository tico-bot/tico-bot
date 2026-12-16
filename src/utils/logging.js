'use strict';

// Fachada de compatibilidade para os módulos que já utilizam utils/logging.
const { formatErrorDetails, logError } = require('../services/tico-logger');

module.exports = { formatErrorDetails, logError };
