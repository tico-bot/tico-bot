'use strict';

// Fachada central: identidade de usuário, classificação de JIDs e identidade da mensagem.
const jid = require('./identity/jid');
const identity = require('./identity/identity');
const messageIdentity = require('./identity/message');

module.exports = { ...jid, ...identity, ...messageIdentity };
