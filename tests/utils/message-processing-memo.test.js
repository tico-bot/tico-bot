'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMessageProcessingMemo } = require('../../src/utils/messaging/message-processing-memo');

function message(chat, id, participant = '5511999999999@s.whatsapp.net') {
  return { key: { remoteJid: chat, id, participant } };
}

test('partilha o resultado entre sessões mesmo quando PN/LID do participante difere', async () => {
  const runOnce = createMessageProcessingMemo();
  let calls = 0;
  const first = message('grupo@g.us', 'msg-1', '5511999999999@s.whatsapp.net');
  const second = message('grupo@g.us', 'msg-1', '12345@lid');

  const [a, b] = await Promise.all([
    runOnce(first, async () => { calls += 1; await Promise.resolve(); return true; }),
    runOnce(second, async () => { calls += 1; return false; }),
  ]);

  assert.equal(calls, 1);
  assert.equal(a, true);
  assert.equal(b, true);
});

test('separa mensagens de grupos diferentes e IDs diferentes', async () => {
  const runOnce = createMessageProcessingMemo();
  let calls = 0;
  await runOnce(message('grupo-a@g.us', 'same'), () => { calls += 1; });
  await runOnce(message('grupo-b@g.us', 'same'), () => { calls += 1; });
  await runOnce(message('grupo-a@g.us', 'other'), () => { calls += 1; });
  assert.equal(calls, 3);
});

test('repete a operação após falha em vez de memorizar uma rejeição', async () => {
  const runOnce = createMessageProcessingMemo();
  const msg = message('grupo@g.us', 'retry');
  await assert.rejects(runOnce(msg, async () => { throw new Error('falha'); }), /falha/);
  assert.equal(await runOnce(msg, async () => 'ok'), 'ok');
});

test('mensagens sem ID não são deduplicadas artificialmente', async () => {
  const runOnce = createMessageProcessingMemo();
  const msg = { key: { remoteJid: 'grupo@g.us' } };
  let calls = 0;
  await runOnce(msg, () => { calls += 1; });
  await runOnce(msg, () => { calls += 1; });
  assert.equal(calls, 2);
});
