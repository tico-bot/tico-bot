'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createGroupStatusWatch,
  GROUP_STATUS_TTL_MS,
} = require('../../../src/services/tico-security/group-status-watch');

function makeMessage(id, overrides = {}) {
  return {
    key: {
      remoteJid: 'grupo@g.us',
      participant: '5511999999999@s.whatsapp.net',
      id,
      fromMe: false,
    },
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: { conversation: 'mensagem de teste' },
    ...overrides,
  };
}

function makeStatus(id, timestamp = Math.floor(Date.now() / 1000)) {
  return {
    key: {
      remoteJid: 'grupo@g.us',
      participant: '5511999999999@s.whatsapp.net',
      id,
      fromMe: false,
    },
    statusKind: 'group',
    messageTimestamp: timestamp,
    message: {
      groupStatusMessageV2: {
        message: { extendedTextMessage: { text: 'Status de teste' } },
      },
    },
  };
}

test('regista Status de grupo recebidos por qualquer socket e expira após 24 horas', () => {
  let currentTime = Date.now();
  const watch = createGroupStatusWatch({ now: () => currentTime });

  const currentStatus = makeStatus('status-actual', Math.floor(currentTime / 1000));
  watch.recordPrimaryMessage(currentStatus);
  assert.deepEqual(watch.getRecentGroupStatuses('grupo@g.us'), [currentStatus]);

  const expiredStatus = makeStatus(
    'status-expirado',
    Math.floor((currentTime - GROUP_STATUS_TTL_MS - 5_000) / 1000),
  );
  watch.recordPrimaryMessage(expiredStatus);
  assert.deepEqual(watch.getRecentGroupStatuses('grupo@g.us'), [currentStatus]);

  currentTime += GROUP_STATUS_TTL_MS + 1;
  assert.deepEqual(watch.getRecentGroupStatuses('grupo@g.us'), []);
  watch.dispose();
});

test('só identifica como exclusiva da Sentinela a mensagem recente notify sem correspondência no principal', async () => {
  const watch = createGroupStatusWatch({ visibilityGraceMs: 10 });

  const message = makeMessage('invisivel');
  const observation = watch.registerSentinelaMessage(message, { type: 'notify' });
  assert.equal(observation?.shouldHandle, true);
  assert.deepEqual(await observation.promise, {
    sentinelaOnly: true,
    reason: 'nao-recebida-pelo-socket-principal',
  });

  assert.equal(watch.registerSentinelaMessage(message, { type: 'notify' }), null,
    'a mesma mensagem não pode disparar outra consulta');
  watch.dispose();
});

test('não dispara consulta quando o mesmo ID também chega ao socket principal durante a janela', async () => {
  const watch = createGroupStatusWatch({ visibilityGraceMs: 50 });
  const message = makeMessage('visivel-ao-principal');
  const observation = watch.registerSentinelaMessage(message, { type: 'notify' });

  setTimeout(() => watch.recordPrimaryMessage(message), 5);
  assert.deepEqual(await observation.promise, {
    sentinelaOnly: false,
    reason: 'recebida-pelo-socket-principal',
  });
  watch.dispose();
});

test('guarda Status recebidos pela Sentinela, mas não trata Status, reacções, histórico ou mensagens antigas como gatilho', () => {
  const watch = createGroupStatusWatch({ visibilityGraceMs: 5 });
  const status = makeStatus('status-via-sentinela');
  const oldMessage = makeMessage('historica', {
    messageTimestamp: Math.floor(Date.now() / 1000) - 10 * 60,
  });
  const reaction = makeMessage('reacao', {
    message: { reactionMessage: { text: '👍' } },
  });

  assert.equal(watch.registerSentinelaMessage(status, { type: 'notify' }), null);
  assert.equal(watch.getRecentGroupStatuses('grupo@g.us').includes(status), true);
  assert.equal(watch.registerSentinelaMessage(oldMessage, { type: 'notify' }), null);
  assert.equal(watch.registerSentinelaMessage(makeMessage('append'), { type: 'append' }), null);
  assert.equal(watch.registerSentinelaMessage(reaction, { type: 'notify' }), null);
  watch.dispose();
});
