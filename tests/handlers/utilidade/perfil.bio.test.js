'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Usuario = require('../../../src/models/Usuario');
const LidMapping = require('../../../src/models/LidMapping');
const CarteiraGrupo = require('../../../src/models/CarteiraGrupo');
const { handleBio } = require('../../../src/handlers/utilidade/perfil');
const perfilHandlerSource = fs.readFileSync(require.resolve('../../../src/handlers/utilidade/perfil'), 'utf8');

const originals = {
  usuarioUpdateMany: Usuario.updateMany,
  usuarioFindOneAndUpdate: Usuario.findOneAndUpdate,
  lidFindOne: LidMapping.findOne,
  lidFind: LidMapping.find,
  walletUpdateMany: CarteiraGrupo.updateMany,
  walletFindOneAndUpdate: CarteiraGrupo.findOneAndUpdate,
};
const pn = '5511999999999@s.whatsapp.net';
const lid = '1234567890@lid';
const group = '120363000000000000@g.us';
let globalUpdate;
let globalUpsert;
let groupUpdate;
let groupUpsert;
let lastMappingQuery;
let lastMessage;
let groupMatchedCount = 2;
let globalMatchedCount = 2;

Usuario.updateMany = async (filter, update) => {
  globalUpdate = { filter, update };
  return { modifiedCount: globalMatchedCount, matchedCount: globalMatchedCount };
};
Usuario.findOneAndUpdate = (filter, update, options) => {
  globalUpsert = { filter, update, options };
  return Promise.resolve({ idWhatsApp: pn, bio: update.$set.bio });
};
CarteiraGrupo.updateMany = async (filter, update) => {
  groupUpdate = { filter, update };
  return { modifiedCount: groupMatchedCount, matchedCount: groupMatchedCount };
};
CarteiraGrupo.findOneAndUpdate = (filter, update, options) => {
  groupUpsert = { filter, update, options };
  return Promise.resolve({ idWhatsApp: filter.idWhatsApp, idGrupo: filter.idGrupo, bio: update.$set.bio });
};
LidMapping.findOne = query => ({
  select() { return this; },
  async lean() {
    lastMappingQuery = query;
    return query.lid === lid || query.pn === pn ? { lid, pn } : null;
  },
});
LidMapping.find = query => ({
  select() { return this; },
  async lean() {
    lastMappingQuery = query;
    const conditions = Array.isArray(query?.$or) ? query.$or : [query];
    const matches = conditions.some(condition => {
      const pns = condition?.pn?.$in;
      const lids = condition?.lid?.$in;
      return (Array.isArray(pns) && pns.includes(pn))
        || (Array.isArray(lids) && lids.includes(lid));
    });
    return matches ? [{ lid, pn }] : [];
  },
});

test.beforeEach(() => {
  globalUpdate = null;
  globalUpsert = null;
  groupUpdate = null;
  groupUpsert = null;
  lastMappingQuery = null;
  lastMessage = null;
  groupMatchedCount = 2;
  globalMatchedCount = 2;
});
test.after(() => {
  Usuario.updateMany = originals.usuarioUpdateMany;
  Usuario.findOneAndUpdate = originals.usuarioFindOneAndUpdate;
  LidMapping.findOne = originals.lidFindOne;
  LidMapping.find = originals.lidFind;
  CarteiraGrupo.updateMany = originals.walletUpdateMany;
  CarteiraGrupo.findOneAndUpdate = originals.walletFindOneAndUpdate;
});

function mockSocket() {
  return { async sendMessage(_jid, content) { lastMessage = content; } };
}

test('!bio em grupo atualiza a apresentação global e sincroniza aliases PN/LID', async () => {
  const bio = 'Gosto de jogos e <filosofia>.';
  await handleBio(mockSocket(), {
    key: { participant: lid, participantPn: pn },
  }, group, `!bio ${bio}`);

  assert.deepEqual(lastMappingQuery, { $or: [{ pn: { $in: [pn] } }, { lid: { $in: [lid] } }] });
  assert.deepEqual(globalUpdate.filter, { idWhatsApp: { $in: [lid, pn] } });
  assert.deepEqual(globalUpdate.update, { $set: { bio } });
  assert.equal(groupUpdate, null, 'a bio do perfil não deve ser gravada na carteira do grupo');
  assert.equal(groupUpsert, null);
  assert.equal(globalUpsert, null);
  assert.match(lastMessage.text, /Bio do perfil atualizada!/);
});

test('!bio em grupo cria a apresentação global quando o usuário ainda não tem registro', async () => {
  globalMatchedCount = 0;
  await handleBio(mockSocket(), {
    key: { participant: lid, participantPn: pn },
  }, group, '!bio Bio desta apresentação');
  assert.deepEqual(globalUpsert.filter, { idWhatsApp: lid });
  assert.deepEqual(globalUpsert.update, { $set: { bio: 'Bio desta apresentação' } });
  assert.equal(globalUpsert.options.upsert, true);
  assert.equal(groupUpdate, null);
  assert.equal(groupUpsert, null);
});

test('!perfil exibe a apresentação global tanto no privado quanto em grupos', () => {
  const inicio = perfilHandlerSource.indexOf("  const bio = typeof userData?.bio === 'string'");
  const fim = perfilHandlerSource.indexOf('  const podeExibirTelefone = ', inicio);
  assert.ok(inicio >= 0 && fim > inicio);
  const leituraDaBio = perfilHandlerSource.slice(inicio, fim);
  assert.match(leituraDaBio, /userData\?\.bio/);
  assert.doesNotMatch(leituraDaBio, /CarteiraGrupo|perfilPorGrupo/);
});

test('!bio no privado continua atualizando a bio global do usuário', async () => {
  await handleBio(mockSocket(), { key: { remoteJid: pn } }, pn, '!bio Bio global');
  assert.deepEqual(globalUpdate.filter, { idWhatsApp: { $in: [pn, lid] } });
  assert.deepEqual(globalUpdate.update, { $set: { bio: 'Bio global' } });
  assert.equal(groupUpdate, null);
  assert.match(lastMessage.text, /Bio do perfil atualizada!/);
});

test('!bio rejeita textos acima de 150 caracteres sem escrever no banco', async () => {
  await handleBio(mockSocket(), { key: { participant: pn } }, group, `!bio ${'x'.repeat(151)}`);
  assert.equal(groupUpdate, null);
  assert.equal(groupUpsert, null);
  assert.equal(globalUpdate, null);
  assert.equal(globalUpsert, null);
  assert.match(lastMessage.text, /Bio muito longa/);
});
