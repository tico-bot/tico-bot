'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMessageUpsertDeduper } = require('../../src/utils/message-upsert-deduper');

test('bloqueia a repetição do mesmo ID entre notify e append', () => {
  const isDuplicate = createMessageUpsertDeduper();
  const message = {
    key: {
      remoteJid: '120363000000000000@g.us',
      participant: '5511999999999@s.whatsapp.net',
      id: 'MESSAGE-1',
    },
  };

  assert.equal(isDuplicate(message, 1_000), false);
  assert.equal(isDuplicate(message, 1_001), true);
});

test('não confunde IDs iguais em conversas ou participantes diferentes', () => {
  const isDuplicate = createMessageUpsertDeduper();
  const base = { key: { remoteJid: '120363000000000000@g.us', id: 'SAME' } };

  assert.equal(isDuplicate(base, 1_000), false);
  assert.equal(isDuplicate({
    key: { remoteJid: '120363000000000001@g.us', id: 'SAME' },
  }, 1_001), false);
  assert.equal(isDuplicate({
    key: { remoteJid: base.key.remoteJid, participant: '5511888888888@s.whatsapp.net', id: 'SAME' },
  }, 1_002), false);
});

test('permite novamente uma mensagem depois do prazo de deduplicação', () => {
  const isDuplicate = createMessageUpsertDeduper({ ttlMs: 100 });
  const message = { key: { remoteJid: '5511999999999@s.whatsapp.net', id: 'MESSAGE-2' } };

  assert.equal(isDuplicate(message, 1_000), false);
  assert.equal(isDuplicate(message, 1_050), true);
  assert.equal(isDuplicate(message, 1_101), false);
});

test('não bloqueia mensagens sem ID válido', () => {
  const isDuplicate = createMessageUpsertDeduper();

  assert.equal(isDuplicate({ key: { remoteJid: '5511999999999@s.whatsapp.net' } }), false);
  assert.equal(isDuplicate({ key: { id: 'NO-CHAT' } }), false);
});
