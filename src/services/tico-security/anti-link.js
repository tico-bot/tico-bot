'use strict';

// Fachada pública do AntiLink. A implementação mantém responsabilidades
// separadas por mensagem, links/domínios e aplicação das consequências.
const message = require('./anti-link-message');
const links = require('./anti-link-links');
const moderation = require('./anti-link-moderation');

module.exports = Object.freeze({
  ...message,
  ...links,
  ...moderation,
});
