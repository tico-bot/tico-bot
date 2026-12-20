'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'group-interface-api-test-secret-2026';

const express = require('express');
const jwt = require('jsonwebtoken');
const Usuario = require('../../src/models/Usuario');
const CarteiraGrupo = require('../../src/models/CarteiraGrupo');
const GrupoConfig = require('../../src/models/GrupoConfig');
const apiRouter = require('../../src/routes/api');

const groupId = '120363000000000001@g.us';
const adminId = '5511999999999@s.whatsapp.net';
const adminAccount = { idWhatsApp: adminId, role: 'admin', tokenVersion: 0, banido: false };
const adminToken = jwt.sign(
  { idWhatsApp: adminId, tokenVersion: 0, tokenType: 'admin-session', role: 'admin', sessionId: 'group-interface-test' },
  process.env.JWT_SECRET,
  { expiresIn: '5m' }
);

const originals = {
  usuarioFindOne: Usuario.findOne,
  aggregate: CarteiraGrupo.aggregate,
  updateMany: CarteiraGrupo.updateMany,
  find: GrupoConfig.find,
  findOneAndUpdate: GrupoConfig.findOneAndUpdate,
};

let server;
let baseUrl;
let configDoc;
let carteiraUpdates;
let configUpdates;
let gruposAgregados;

test.before(async () => {
  configDoc = {
    idGrupo: groupId,
    modoInterface: 'interativo',
    planoAcessoManual: 'automatico',
    antiPalavraAtivo: false,
    antiFloodAtivo: false,
    antiLinkGp: null,
  };
  Usuario.findOne = () => ({
    select() { return this; },
    lean: async () => ({ ...adminAccount }),
  });
  carteiraUpdates = [];
  configUpdates = [];
  gruposAgregados = [
    { _id: groupId, membros: 4, xpTotal: 120, mensagens: {} },
    { _id: '120363000000000002@g.us', membros: 2, xpTotal: 30, mensagens: {} },
  ];

  CarteiraGrupo.aggregate = async () => gruposAgregados;
  CarteiraGrupo.updateMany = async (...args) => {
    carteiraUpdates.push(args);
    return { acknowledged: true, modifiedCount: 1 };
  };
  GrupoConfig.find = () => ({
    lean: async () => [{ ...configDoc }],
  });
  GrupoConfig.findOneAndUpdate = async (filter, update, options) => {
    configUpdates.push({ filter, update, options });
    configDoc = { ...configDoc, ...(update.$set || {}) };
    return configDoc;
  };

  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
  Usuario.findOne = originals.usuarioFindOne;
  CarteiraGrupo.aggregate = originals.aggregate;
  CarteiraGrupo.updateMany = originals.updateMany;
  GrupoConfig.find = originals.find;
  GrupoConfig.findOneAndUpdate = originals.findOneAndUpdate;
  if (server) await new Promise(resolve => server.close(resolve));
});

async function patchConfig(body) {
  return fetch(`${baseUrl}/admin/grupo/${encodeURIComponent(groupId)}/config`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

test('GET /grupos reports interactive mode for saved and unconfigured groups', async () => {
  configDoc.modoInterface = 'tradicional';
  const response = await fetch(`${baseUrl}/grupos`);
  assert.equal(response.status, 200);
  const { grupos } = await response.json();

  assert.equal(grupos[0].config.modoInterface, 'interativo');
  assert.equal(grupos[1].config.modoInterface, 'interativo');
});

test('GET /grupos returns persisted moderation filters and the manual access plan', async () => {
  configDoc.antiPalavraAtivo = true;
  configDoc.antiFloodAtivo = true;
  configDoc.antiLinkGp = true;
  configDoc.planoAcessoManual = 'vip';

  const response = await fetch(`${baseUrl}/grupos`);
  assert.equal(response.status, 200);
  const { grupos } = await response.json();
  assert.equal(grupos[0].config.antiPalavraAtivo, true);
  assert.equal(grupos[0].config.antiFloodAtivo, true);
  assert.equal(grupos[0].config.antiLinkGp, true);
  assert.equal(grupos[0].config.planoAcessoManual, 'vip');
  assert.equal(grupos[1].config.antiPalavraAtivo, false);
  assert.equal(grupos[1].config.planoAcessoManual, 'automatico');
});

test('admin can activate interactive mode directly in GrupoConfig', async () => {
  const response = await patchConfig({ modoInterface: 'interativo' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(configDoc.modoInterface, 'interativo');
  assert.equal(configUpdates.at(-1).filter.idGrupo, groupId);
  assert.deepEqual(configUpdates.at(-1).update, { $set: { modoInterface: 'interativo' } });
  assert.equal(configUpdates.at(-1).options.runValidators, true);
  assert.equal(carteiraUpdates.length, 0, 'modoInterface não deve ser gravado nas carteiras individuais');
});

test('admin can enable and disable all dashboard moderation filters in GrupoConfig', async () => {
  const enabled = {
    antiLinkGp: true,
    antiPalavraAtivo: true,
    antiVideoAtivo: true,
    antiImgAtivo: true,
    antiAudioAtivo: true,
    antiDocAtivo: true,
    antiContatoAtivo: true,
    antiStickerAtivo: true,
    antiLocAtivo: true,
    antiCatalogoAtivo: true,
    antiStatusGrupoAtivo: true,
    slowModeAtivo: true,
    antiFloodAtivo: true,
  };
  const response = await patchConfig(enabled);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(
    Object.fromEntries(Object.keys(enabled).map(field => [field, configDoc[field]])),
    enabled,
  );
  assert.deepEqual(configUpdates.at(-1).update, { $set: enabled });
  assert.equal(carteiraUpdates.length, 0, 'os filtros devem ser salvos no GrupoConfig, não nas carteiras');

  const disabled = Object.fromEntries(Object.keys(enabled).map(field => [field, false]));
  const disableResponse = await patchConfig(disabled);
  assert.equal(disableResponse.status, 200);
  assert.deepEqual(
    Object.fromEntries(Object.keys(disabled).map(field => [field, configDoc[field]])),
    disabled,
  );
});

test('admin can grant and revoke manual VIP without changing billing', async () => {
  const vipResponse = await patchConfig({ planoAcessoManual: 'vip' });
  assert.equal(vipResponse.status, 200);
  assert.equal(configDoc.planoAcessoManual, 'vip');
  assert.deepEqual(configUpdates.at(-1).update, { $set: { planoAcessoManual: 'vip' } });

  const automaticResponse = await patchConfig({ planoAcessoManual: 'automatico' });
  assert.equal(automaticResponse.status, 200);
  assert.equal(configDoc.planoAcessoManual, 'automatico');
});

test('API rejects invalid filter values and manual plans', async () => {
  const before = { ...configDoc };
  const countBefore = configUpdates.length;

  const invalidFilter = await patchConfig({ antiFloodAtivo: 'true' });
  assert.equal(invalidFilter.status, 400);
  assert.equal(configUpdates.length, countBefore);

  const invalidPlan = await patchConfig({ planoAcessoManual: 'premium-inventado' });
  assert.equal(invalidPlan.status, 400);
  assert.deepEqual(configDoc, before);
});

test('admin cannot restore the removed traditional interface', async () => {
  const before = configDoc.modoInterface;
  const countBefore = configUpdates.length;
  const response = await patchConfig({ modoInterface: 'tradicional' });

  assert.equal(response.status, 400);
  assert.equal(configDoc.modoInterface, before);
  assert.equal(configUpdates.length, countBefore);
  assert.match((await response.json()).error, /modo tradicional foi removido/u);
});

test('API rejects unsupported interface modes without changing the saved preference', async () => {
  const before = configDoc.modoInterface;
  const countBefore = configUpdates.length;
  const response = await patchConfig({ modoInterface: 'automatico' });

  assert.equal(response.status, 400);
  assert.equal(configDoc.modoInterface, before);
  assert.equal(configUpdates.length, countBefore);
});
