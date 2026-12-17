'use strict';

// Fachada de compatibilidade: implementação organizada por domínio.
const identity = require('./identity/identity');
const messageIdentity = require('./identity/message');

module.exports = { ...identity, ...messageIdentity };
