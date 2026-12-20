'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const LidMapping = require('../../../src/models/LidMapping');
const { handleMinhaContagem } = require('../../../src/handlers/grupo/info.minhas-mensagens');

const groupJid = '120363000000000001@g.us';
const otherGroupJid = '120363000000000002@g.us';
const pn = '5511999999999@s.whatsapp.net';
const lid = '123456789012345@lid';

function createSocket() {
  const sent = [];
  return {
    sent,
    sock: {
      async sendMessage(...args) {
        sent.push(args);
        return {};
      },
    },
  };
}

function mappingQuery(rows) {
  return () => ({
    select() { return this; },
    lean: async () => rows,
  });
}

test('/msg apresenta somente as mensagens da pessoa no grupo atual', async () => {
  const originalFind = LidMapping.find;
  const { sock, sent } = createSocket();
  const counters = new Map([
    [groupJid + '|' + pn, 7],
    [groupJid + '|' + lid, 4],
    [otherGroupJid + '|' + pn, 200],
  ]);
  LidMapping.find = mappingQuery([{ pn, lid, source: 'group_metadata' }]);

  try {
    await handleMinhaContagem(
      sock,
      { key: { remoteJid: groupJid, participant: lid }, pushName: 'Felipe', message: {} },
      groupJid,
      counters,
      lid,
      [pn],
      { [pn]: 'Felipe' },
    );

    assert.equal(sent.length, 1);
    assert.match(sent[0][1].text, /SUAS MENSAGENS/u);
    assert.match(sent[0][1].text, /Felipe/u);
    assert.match(sent[0][1].text, /Neste grupo: \*11 mensagens\*/u);
    assert.doesNotMatch(sent[0][1].text, /200/u);
    assert.equal(sent[0][2].quoted.key.remoteJid, groupJid);
  } finally {
    LidMapping.find = originalFind;
  }
});

test('/msg não junta PN e LID sem vínculo verificado', async () => {
  const originalFind = LidMapping.find;
  const { sock, sent } = createSocket();
  const counters = new Map([
    [groupJid + '|' + pn, 7],
    [groupJid + '|' + lid, 4],
  ]);
  LidMapping.find = mappingQuery([]);

  try {
    await handleMinhaContagem(
      sock,
      { key: { remoteJid: groupJid, participant: pn }, pushName: 'Felipe', message: {} },
      groupJid,
      counters,
      pn,
      [],
      { [pn]: 'Felipe' },
    );

    assert.equal(sent.length, 1);
    assert.match(sent[0][1].text, /Neste grupo: \*7 mensagens\*/u);
  } finally {
    LidMapping.find = originalFind;
  }
});

test('/msg orienta o utilizador quando usado fora de um grupo', async () => {
  const { sock, sent } = createSocket();
  await handleMinhaContagem(
    sock,
    { key: { remoteJid: pn }, message: {} },
    pn,
    new Map(),
    pn,
  );

  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /só pode ser usado dentro de um grupo/u);
});
