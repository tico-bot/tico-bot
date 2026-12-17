'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveMessageIdentity } = require('../../src/utils/identity');
const LidMapping = require('../../src/models/LidMapping');
const Usuario = require('../../src/models/Usuario');

function substituirModelos({ rows = [], exists = async () => false } = {}) {
  const originalFind = LidMapping.find;
  const originalExists = Usuario.exists;
  const consultas = [];

  LidMapping.find = query => ({
    select() { return this; },
    async lean() {
      consultas.push(query);
      return rows;
    },
  });
  Usuario.exists = exists;

  return {
    consultas,
    restaurar() {
      LidMapping.find = originalFind;
      Usuario.exists = originalExists;
    },
  };
}

const LID = '123456789012345@lid';
const PN = '5565993354137@s.whatsapp.net';
const GRUPO = '120363000000000000@g.us';

function mensagemComPar(lid = LID, pn = PN) {
  return {
    key: {
      remoteJid: GRUPO,
      participant: lid,
      participantPn: pn,
      senderPn: pn,
      senderLid: lid,
    },
  };
}

test('usa o par PN/LID confirmado pela metadata do grupo e resolve a conta canónica', async () => {
  const stub = substituirModelos({
    rows: [{ lid: LID, pn: PN, source: 'group_metadata', verifiedAt: new Date() }],
    exists: async query => query.idWhatsApp === PN,
  });

  try {
    const identidade = await resolveMessageIdentity(mensagemComPar());

    assert.equal(identidade.senderJid, LID);
    assert.deepEqual(identidade.alternateJids, [PN]);
    assert.deepEqual(identidade.verifiedIdentityMappings, [{ lid: LID, pn: PN }]);
    assert.equal(identidade.canonicalUserId, PN);
    assert.equal(stub.consultas.length, 1);
    assert.ok(stub.consultas[0].$or.every(condition => condition.source === 'group_metadata'));
  } finally {
    stub.restaurar();
  }
});

test('não aceita um par que aparece apenas nos campos alternativos da mensagem', async () => {
  const stub = substituirModelos({
    rows: [{ lid: LID, pn: PN, source: 'message_fields' }],
    exists: async query => query.idWhatsApp === PN,
  });

  try {
    const identidade = await resolveMessageIdentity(mensagemComPar());

    assert.deepEqual(identidade.verifiedIdentityMappings, []);
    assert.equal(identidade.canonicalUserId, LID);
  } finally {
    stub.restaurar();
  }
});

test('rejeita um PN associado a mais de um LID', async () => {
  const stub = substituirModelos({
    rows: [
      { lid: LID, pn: PN, source: 'group_metadata' },
      { lid: '222222222222222@lid', pn: PN, source: 'group_metadata' },
    ],
  });

  try {
    const identidade = await resolveMessageIdentity(mensagemComPar());

    assert.deepEqual(identidade.verifiedIdentityMappings, []);
    assert.equal(identidade.canonicalUserId, LID);
  } finally {
    stub.restaurar();
  }
});

test('rejeita o mapeamento quando o alias PN da mensagem contradiz o par verificado', async () => {
  const pnContraditorio = '5565991111222@s.whatsapp.net';
  const stub = substituirModelos({
    rows: [{ lid: LID, pn: PN, source: 'group_metadata' }],
  });

  try {
    const identidade = await resolveMessageIdentity({
      key: {
        remoteJid: GRUPO,
        participant: LID,
        participantPn: pnContraditorio,
        senderPn: pnContraditorio,
      },
    });

    assert.deepEqual(identidade.verifiedIdentityMappings, []);
    assert.equal(identidade.canonicalUserId, LID);
  } finally {
    stub.restaurar();
  }
});

test('mantém o JID principal quando não existe mapeamento PN/LID', async () => {
  const stub = substituirModelos({ rows: [] });

  try {
    const identidade = await resolveMessageIdentity({
      key: { remoteJid: GRUPO, participant: LID },
    });

    assert.deepEqual(identidade.verifiedIdentityMappings, []);
    assert.equal(identidade.canonicalUserId, LID);
  } finally {
    stub.restaurar();
  }
});

test('não tenta resolver uma mensagem sem remetente', async () => {
  const stub = substituirModelos();

  try {
    assert.equal(await resolveMessageIdentity({ key: { fromMe: true } }), null);
    assert.equal(stub.consultas.length, 0);
  } finally {
    stub.restaurar();
  }
});
