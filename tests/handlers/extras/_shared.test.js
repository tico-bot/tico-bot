'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { getOwners, isOwnerJid, isOwnerIdentity } = require('../../../src/handlers/extras/_shared');
const LidMapping = require('../../../src/models/LidMapping');

test('número cadastrado como ADM supremo mantém permissão global fixa', () => {
  const original = process.env.BOT_OWNERS;
  try {
    delete process.env.BOT_OWNERS;
    assert.ok(getOwners().includes('5565993354137'));
    assert.equal(isOwnerJid('5565993354137@s.whatsapp.net'), true);
    assert.equal(isOwnerJid('5565993354137:4@s.whatsapp.net'), true);
    assert.equal(isOwnerJid('+55 65 99335-4137'), true);
    assert.equal(isOwnerJid('65993354137@s.whatsapp.net'), true);
    assert.equal(isOwnerJid('65993354137'), true);
  } finally {
    if (original === undefined) delete process.env.BOT_OWNERS;
    else process.env.BOT_OWNERS = original;
  }
});


test('ADM supremo é reconhecido quando o JID principal é LID e o PN alternativo é informado', async () => {
  assert.equal(
    isOwnerJid('123456789012345@lid', '5565993354137@s.whatsapp.net'),
    true,
  );
  assert.equal(
    await isOwnerIdentity('123456789012345@lid', ['5565993354137@s.whatsapp.net']),
    true,
  );
});

test('ADM supremo é reconhecido pelo mapeamento salvo quando só chega o LID', async () => {
  const original = LidMapping.find;
  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [{ lid: '123456789012345@lid', pn: '5565993354137@s.whatsapp.net' }],
  });
  try {
    assert.equal(await isOwnerIdentity('123456789012345@lid'), true);
  } finally {
    LidMapping.find = original;
  }
});

test('isOwnerIdentity nunca interpreta participant.lid numérico como telefone PN', async () => {
  assert.equal(
    await isOwnerIdentity('123456789012345@s.whatsapp.net', '5565993354137'),
    false,
  );
});
