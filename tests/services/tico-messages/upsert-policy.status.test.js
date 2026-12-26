'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  shouldProcessMessageUpsert,
  isRecentGroupStatusAppend,
  APPEND_GROUP_STATUS_MAX_AGE_SECONDS,
} = require('../../../src/services/tico-messages/upsert-policy');

const group = '120363000000000088@g.us';
const participant = '5511888888888@s.whatsapp.net';
const now = Math.floor(Date.now() / 1000);

function makeStatus(overrides = {}) {
  return {
    key: { remoteJid: group, participant, id: 'group-status-1', fromMe: false },
    statusKind: 'group',
    messageTimestamp: now,
    message: {
      groupStatusMessageV2: {
        message: { extendedTextMessage: { text: 'publicação de status' } },
      },
    },
    ...overrides,
  };
}

test('aceita Status de grupo recente recebido como append', () => {
  const status = makeStatus();
  assert.equal(isRecentGroupStatusAppend(status, now), true);
  assert.equal(shouldProcessMessageUpsert('append', status, now), true);
});

test('não reprocessa Status de grupo expirado ou sem timestamp em append', () => {
  const expired = makeStatus({
    messageTimestamp: now - APPEND_GROUP_STATUS_MAX_AGE_SECONDS - 1,
  });
  const missingTimestamp = makeStatus({ messageTimestamp: undefined });

  assert.equal(isRecentGroupStatusAppend(expired, now), false);
  assert.equal(shouldProcessMessageUpsert('append', expired, now), false);
  assert.equal(shouldProcessMessageUpsert('notify', expired, now), false);
  assert.equal(isRecentGroupStatusAppend(missingTimestamp, now), false);
  assert.equal(shouldProcessMessageUpsert('append', missingTimestamp, now), false);
  assert.equal(shouldProcessMessageUpsert('notify', missingTimestamp, now), false);
});

test('não confunde Status pessoal, reação ou mensagem comum com publicação de Status de grupo', () => {
  const personalStatus = makeStatus({
    key: { remoteJid: 'status@broadcast', participant, id: 'personal-status' },
    statusKind: 'personal',
  });
  const reaction = makeStatus({
    message: { reactionMessage: { text: '❤️' } },
  });
  const ordinaryAppend = {
    key: { remoteJid: group, participant, id: 'ordinary-history' },
    messageTimestamp: now,
    message: { conversation: 'mensagem histórica normal' },
  };

  assert.equal(shouldProcessMessageUpsert('append', personalStatus, now), false);
  assert.equal(shouldProcessMessageUpsert('append', reaction, now), false);
  assert.equal(shouldProcessMessageUpsert('append', ordinaryAppend, now), false);
});

test('mantém a política actual para notify e append de comandos recentes', () => {
  const notifyMessage = {
    key: { remoteJid: group, participant, id: 'notify-normal' },
    message: { conversation: 'mensagem comum' },
  };
  const recentCommand = {
    key: { remoteJid: group, participant, id: 'append-command' },
    messageTimestamp: now,
    message: { conversation: '!menu' },
  };

  assert.equal(shouldProcessMessageUpsert('notify', notifyMessage, now), true);
  assert.equal(shouldProcessMessageUpsert('append', recentCommand, now), true);
});
