'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveMessageIdentity } = require('../../src/utils/identity');
const LidMapping = require('../../src/models/accounts/LidMapping');
const Usuario = require('../../src/models/Usuario');
const { hasUnrestrictedTicoAccess } = require('../../src/config/tico-access-users');

const OWNER_PN = '5565993354137@s.whatsapp.net';
const OWNER_LID = '98765432109876@lid';

test('a exceção individual usa os quatro módulos centrais de identidade e exige vínculo PN/LID verificado', async () => {
  const originalFind = LidMapping.find;
  const originalExists = Usuario.exists;
  let mappingRows = [];

  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => mappingRows,
  });
  Usuario.exists = async () => false;

  const message = {
    key: {
      remoteJid: '120363000000000001@g.us',
      participant: OWNER_LID,
      senderPn: '5565993354137',
      fromMe: false,
    },
  };

  try {
    mappingRows = [{
      lid: OWNER_LID,
      pn: OWNER_PN,
      source: null,
    }];
    const unverifiedIdentity = await resolveMessageIdentity(message);

    assert.deepEqual(unverifiedIdentity.verifiedIdentityMappings, []);
    assert.equal(
      hasUnrestrictedTicoAccess([unverifiedIdentity]),
      false,
      'um alias PN sem confirmação pela metadata não pode liberar o acesso',
    );

    mappingRows = [{
      lid: OWNER_LID,
      pn: OWNER_PN,
      source: 'group_metadata',
      verifiedAt: new Date('2026-12-16T12:00:00.000Z'),
    }];
    const verifiedIdentity = await resolveMessageIdentity(message);

    assert.deepEqual(verifiedIdentity.verifiedIdentityMappings, [{
      lid: OWNER_LID,
      pn: OWNER_PN,
    }]);
    assert.equal(
      hasUnrestrictedTicoAccess([verifiedIdentity]),
      true,
      'o vínculo PN/LID confirmado deve reconhecer o usuário autorizado',
    );
  } finally {
    LidMapping.find = originalFind;
    Usuario.exists = originalExists;
  }
});

test('a exceção reconhece o JID telefônico, sufixos de dispositivo e variantes brasileiras oficiais', () => {
  for (const jid of [
    '5565993354137:12@s.whatsapp.net',
    '556593354137@s.whatsapp.net',
    '65993354137@s.whatsapp.net',
    '6593354137@s.whatsapp.net',
  ]) {
    assert.equal(hasUnrestrictedTicoAccess([jid]), true, jid);
  }

  assert.equal(
    hasUnrestrictedTicoAccess(['5511999999999@s.whatsapp.net']),
    false,
  );
});
