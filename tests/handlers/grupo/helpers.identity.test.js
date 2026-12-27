'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isAdmin,
  isBotJid,
  getVerifiedGroupParticipant,
  resolveTargetJid,
  clearGroupMetadataCache,
} = require('../../../src/handlers/grupo/helpers');
const { isOwnerJid, isOwnerIdentity } = require('../../../src/handlers/extras/_shared');

test('isBotJid não interpreta um bot LID numérico sem domínio como PN', () => {
  const pn = '5565993354137@s.whatsapp.net';
  const lid = '5565993354137@lid';
  assert.equal(isBotJid(pn, '5565993354137'), false);
  assert.equal(isBotJid(pn, lid), false);
  assert.equal(isBotJid(lid, lid), true);
});

test('ADM supremo recebe permissão global por LID somente com vínculo confirmado pela metadata', async () => {
  const LidMapping = require('../../../src/models/LidMapping');
  const originalFind = LidMapping.find;
  const lid = '123456789012345@lid';
  const pn = '5565993354137@s.whatsapp.net';

  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [{
      lid,
      pn,
      source: 'group_metadata',
      verifiedAt: new Date(),
    }],
  });

  try {
    assert.equal(await isAdmin(null, 'grupo@g.us', lid, [pn]), true);
  } finally {
    LidMapping.find = originalFind;
  }
});

test('alias PN do ADM Supremo não concede permissão a um LID sem vínculo confirmado', async () => {
  const LidMapping = require('../../../src/models/LidMapping');
  const originalFind = LidMapping.find;
  const lid = '987654321098765@lid';
  LidMapping.find = () => ({
    select() { return this; },
    // Registros antigos sem origem validada não podem conceder ADM global.
    lean: async () => [{
      lid,
      pn: '5565993354137@s.whatsapp.net',
      source: null,
      verifiedAt: null,
    }],
  });
  try {
    assert.equal(
      await isAdmin(null, 'grupo-sem-metadata@g.us', lid, ['5565993354137@s.whatsapp.net']),
      false,
    );
  } finally {
    LidMapping.find = originalFind;
  }
});

test('ADM+ é reconhecido diretamente pelo número, sem consultar metadados do grupo', async () => {
  assert.equal(
    await isAdmin(null, 'grupo@g.us', '5565993354137@s.whatsapp.net'),
    true,
  );
});

test('ADM+ é reconhecido pelo PN da metadata mesmo quando o remetente só chega como LID', async () => {
  const LidMapping = require('../../../src/models/LidMapping');
  const originalFindOne = LidMapping.findOne;
  const originalFind = LidMapping.find;
  const group = '120363000000000000@g.us';
  const lid = '123456789012345@lid';
  const cache = global._groupMetadataCache || (global._groupMetadataCache = new Map());
  const previous = cache.get(group);

  LidMapping.findOne = () => ({ lean: async () => null });
  LidMapping.find = () => ({ select() { return this; }, lean: async () => [{ lid, pn: '5565993354137@s.whatsapp.net' }] });
  cache.set(group, {
    meta: { participants: [{ id: '5565993354137@s.whatsapp.net', lid, admin: null }] },
    fetchedAt: Date.now(),
  });

  try {
    assert.equal(await isAdmin(null, group, lid), true);
  } finally {
    LidMapping.findOne = originalFindOne;
    LidMapping.find = originalFind;
    if (previous) cache.set(group, previous);
    else cache.delete(group);
  }
});

test('verificação administrativa forçada ignora metadata em cache após rebaixamento', async () => {
  clearGroupMetadataCache();
  const group = '120363000000000009@g.us';
  const adminJid = '5511222233333@s.whatsapp.net';
  const cache = global._groupMetadataCache || (global._groupMetadataCache = new Map());
  const previous = cache.get(group);
  cache.set(group, {
    meta: { participants: [{ id: adminJid, admin: 'admin' }] },
    fetchedAt: Date.now(),
  });
  let calls = 0;
  const sock = {
    async groupMetadata() {
      calls += 1;
      return { participants: [{ id: adminJid, admin: null }] };
    },
  };

  try {
    assert.equal(await isAdmin(sock, group, adminJid, [], { forceRefresh: true }), false);
    assert.equal(calls, 1, 'a autorização deve consultar a metadata actual em vez de reutilizar o cache');
  } finally {
    if (previous) cache.set(group, previous);
    else cache.delete(group);
    clearGroupMetadataCache();
  }
});

test('não confunde PN e LID que só têm os mesmos dígitos, sem par confirmado', async () => {
  const LidMapping = require('../../../src/models/LidMapping');
  const originalFind = LidMapping.find;
  const originalFindOne = LidMapping.findOne;
  const group = '120363000000000001@g.us';
  const lid = '123456789012345@lid';
  const cache = global._groupMetadataCache || (global._groupMetadataCache = new Map());
  const previous = cache.get(group);
  LidMapping.findOne = () => ({ lean: async () => null });
  LidMapping.find = () => ({ select: () => ({ lean: async () => [] }) });
  cache.set(group, {
    meta: { participants: [{ id: '123456789012345@s.whatsapp.net', admin: 'admin' }] },
    fetchedAt: Date.now(),
  });
  try {
    assert.equal(await isAdmin(null, group, lid), false);
  } finally {
    LidMapping.findOne = originalFindOne;
    LidMapping.find = originalFind;
    if (previous) cache.set(group, previous);
    else cache.delete(group);
  }
});

test('ADM supremo não é confundido com um LID que tenha os mesmos dígitos do telefone', async () => {
  const LidMapping = require('../../../src/models/LidMapping');
  const originalFindOne = LidMapping.findOne;
  const originalFind = LidMapping.find;
  LidMapping.findOne = () => ({ lean: async () => null });
  LidMapping.find = () => ({ select() { return this; }, lean: async () => [] });
  try {
    assert.equal(isOwnerJid('5565993354137@s.whatsapp.net'), true);
    assert.equal(isOwnerJid('65993354137@s.whatsapp.net'), true);
    assert.equal(isOwnerJid('5565993354137@lid'), false);
    assert.equal(isOwnerJid('5565993354137@dominio-invalido'), false);
    assert.equal(await isOwnerIdentity('5565993354137@lid'), false);
  } finally {
    LidMapping.findOne = originalFindOne;
    LidMapping.find = originalFind;
  }
});


test('resolve participante PN/LID apenas quando os aliases convergem para um único registo actual', async () => {
  clearGroupMetadataCache();
  const group = '120363000000000002@g.us';
  const lid = '123456789012345@lid';
  const pn = '5565993354137@s.whatsapp.net';
  const participant = { id: lid, pn, admin: null };
  const sock = {
    async groupMetadata() {
      return { participants: [participant] };
    },
  };

  try {
    const resolved = await getVerifiedGroupParticipant(sock, group, lid, [pn]);
    assert.equal(resolved, participant);
  } finally {
    clearGroupMetadataCache();
  }
});

test('rejeita identidade PN/LID ambígua mesmo depois de actualizar a metadata', async () => {
  clearGroupMetadataCache();
  const group = '120363000000000003@g.us';
  const lid = '123456789012345@lid';
  const pn = '5565993354137@s.whatsapp.net';
  let calls = 0;
  const sock = {
    async groupMetadata() {
      calls += 1;
      return {
        participants: [
          { id: lid, admin: null },
          { id: pn, admin: null },
        ],
      };
    },
  };

  try {
    const resolved = await getVerifiedGroupParticipant(sock, group, lid, [pn]);
    assert.equal(resolved, null);
    assert.equal(calls, 2, 'deve tentar uma consulta forçada e continuar a rejeitar a ambiguidade');
  } finally {
    clearGroupMetadataCache();
  }
});

test('não valida participantes para destinos que não sejam grupos', async () => {
  assert.equal(
    await getVerifiedGroupParticipant(
      { async groupMetadata() { throw new Error('não deveria consultar'); } },
      '5511999999999@s.whatsapp.net',
      '5511999999999@s.whatsapp.net',
    ),
    null,
  );
});


test('resolveTargetJid estrito preserva LID quando o PN correspondente é partilhado', async () => {
  clearGroupMetadataCache();
  const group = '120363000000000010@g.us';
  const lid = '123456789012345@lid';
  const otherLid = '123456789012346@lid';
  const sharedPn = '5511222233333@s.whatsapp.net';
  const sock = {
    async groupMetadata() {
      return {
        participants: [
          { id: lid, pn: sharedPn, admin: null },
          { id: otherLid, pn: sharedPn, admin: null },
        ],
      };
    },
  };
  const msg = { key: { remoteJid: group } };
  const content = {
    extendedTextMessage: {
      contextInfo: { mentionedJid: [lid] },
    },
  };

  try {
    const target = await resolveTargetJid(
      sock,
      msg,
      content,
      group,
      { resolveStoredLidMapping: false },
    );
    assert.equal(target, lid);
  } finally {
    clearGroupMetadataCache();
  }
});

test('resolveTargetJid em modo estrito não usa um vínculo PN/LID histórico para substituir o alvo', async () => {
  const LidMapping = require('../../../src/models/LidMapping');
  const originalFind = LidMapping.find;
  const group = '120363000000000004@g.us';
  const lid = '123456789012345@lid';
  let mappingQueries = 0;
  LidMapping.find = () => {
    mappingQueries += 1;
    throw new Error('A consulta histórica não deve ser chamada no modo estrito.');
  };
  clearGroupMetadataCache();

  try {
    const sock = {
      async groupMetadata() {
        return { participants: [{ id: lid, admin: null }] };
      },
    };
    const msg = { key: { remoteJid: group } };
    const content = {
      extendedTextMessage: {
        contextInfo: { mentionedJid: [lid] },
      },
    };

    const target = await resolveTargetJid(
      sock,
      msg,
      content,
      group,
      { resolveStoredLidMapping: false },
    );

    assert.equal(target, lid);
    assert.equal(mappingQueries, 0);
  } finally {
    LidMapping.find = originalFind;
    clearGroupMetadataCache();
  }
});
