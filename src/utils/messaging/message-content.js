'use strict';

const MESSAGE_WRAPPERS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  // Outros envelopes de conteúdo previstos pelo Baileys.
  'documentWithCaptionMessage',
  'editedMessage',
  'associatedChildMessage',
  'pollCreationOptionImageMessage',
  'groupStatusMessage',
  'groupStatusMessageV2',
  'deviceSentMessage',
];

/**
 * Normaliza os mesmos envelopes de conteúdo usados pelo Baileys, incluindo
 * mensagens temporárias, editadas, associadas e respostas/filhas de grupo.
 * Os envelopes podem estar aninhados (por exemplo, associatedChild + ephemeral).
 */
function unwrapMessageContent(message) {
  let current = message;

  for (let depth = 0; depth < 10 && current && typeof current === 'object'; depth += 1) {
    let nested = null;
    for (const field of MESSAGE_WRAPPERS) {
      if (current[field]?.message) {
        nested = current[field].message;
        break;
      }
    }
    if (!nested) break;
    current = nested;
  }

  return current;
}

const NON_USER_MESSAGE_TYPES = new Set([
  'protocolMessage',
  'senderKeyDistributionMessage',
  'messageContextInfo',
  'keepInChatMessage',
  'pinInChatMessage',
  'callLogMessage',
  'notificationMessage',
  'ciphertextMessage',
  'encReactionMessage',
]);

/** Identifica conteúdo enviado pelo usuário, excluindo eventos internos do protocolo. */
function isCountableMessageContent(content) {
  if (!content || typeof content !== 'object') return false;

  return Object.entries(content).some(([type, value]) => {
    if (value == null || NON_USER_MESSAGE_TYPES.has(type)) return false;
    if (type === 'conversation') return typeof value === 'string' && value.trim().length > 0;
    return type.endsWith('Message');
  });
}

module.exports = { unwrapMessageContent, isCountableMessageContent };
