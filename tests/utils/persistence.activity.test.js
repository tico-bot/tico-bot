'use strict';

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const persistence = require('../../src/utils/persistence');

test('contabiliza comandos na atividade consolidada usando a identidade fornecida', () => {
  const group = '120363000000000003@g.us';
  const sender = '1234567890@lid';
  const canonical = '5511999999999@s.whatsapp.net';
  const key = group + '|' + canonical;
  const previousActivity = persistence.groupActivityCount.get(key);
  const previousLegacy = persistence.groupCmdCount.get(group + '|' + sender);
  const previousGlobal = persistence.cmdCount.get(sender);

  try {
    persistence.contarCmd(sender, group, canonical);
    assert.deepEqual(persistence.groupActivityCount.get(key), {
      messages: 0,
      commands: 1,
      stickers: 0,
      images: 0,
      videos: 0,
      audios: 0,
      documents: 0,
      interactions: 0,
      other: 0,
    });
    assert.equal(persistence.groupCmdCount.get(group + '|' + sender), (previousLegacy || 0) + 1);
  } finally {
    if (previousActivity === undefined) persistence.groupActivityCount.delete(key);
    else persistence.groupActivityCount.set(key, previousActivity);
    if (previousLegacy === undefined) persistence.groupCmdCount.delete(group + '|' + sender);
    else persistence.groupCmdCount.set(group + '|' + sender, previousLegacy);
    if (previousGlobal === undefined) persistence.cmdCount.delete(sender);
    else persistence.cmdCount.set(sender, previousGlobal);
    persistence.stopPersistence();
  }
});
