'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../../models/GrupoConfig');
const helpers = require('./helpers');

const originalFindOne = GrupoConfig.findOne;
const originalMetadata = helpers.getGroupMetadataCached;
let config;
let metadata;
let metadataCalls;

helpers.getGroupMetadataCached = async () => {
  metadataCalls += 1;
  if (metadata instanceof Error) throw metadata;
  return metadata;
};

const configuracao = require('./configuracao');

let nextGroup = 10;

function group() {
  nextGroup += 1;
  return `1203630000000000${String(nextGroup).padStart(4, '0')}@g.us`;
}

const participante = '5511999999001@s.whatsapp.net';
const bot = '5511999999000@s.whatsapp.net';

test.beforeEach(() => {
  config = {
    slowModeAtivo: false,
    slowModeSegundos: 30,
    antiFloodAtivo: false,
    antiFloodLimite: 2,
    antiFloodJanelaMs: 10_000,
  };
  metadata = { participants: [{ id: participante, admin: null }] };
  metadataCalls = 0;
  GrupoConfig.findOne = () => ({ lean: async () => config });
});

test.after(() => {
  GrupoConfig.findOne = originalFindOne;
  helpers.getGroupMetadataCached = originalMetadata;
});

test('proteções desligadas não consultam metadata nem limitam mensagens', async () => {
  metadata = new Error('não deve consultar permissões com as proteções desligadas');
  const jid = group();

  assert.equal(await configuracao.verificarSlowMode({}, jid, participante, bot), true);
  assert.equal(await configuracao.verificarAntiFlood({}, jid, participante, bot), false);
  assert.equal(metadataCalls, 0);
});

test('Slow Mode e Anti-Flood isentam administradores confirmados pela metadata', async () => {
  const jid = group();
  config.slowModeAtivo = true;
  config.antiFloodAtivo = true;
  metadata = { participants: [{ id: participante, admin: 'admin' }] };

  for (let i = 0; i < 4; i += 1) {
    assert.equal(await configuracao.verificarSlowMode({}, jid, participante, bot), true);
    assert.equal(await configuracao.verificarAntiFlood({}, jid, participante, bot), false);
  }
  assert.equal(metadataCalls, 1, 'permissão é reaproveitada pelo cache curto');
});

test('Slow Mode limita membros e não renova o bloqueio após tentativas barradas', async () => {
  const jid = group();
  config.slowModeAtivo = true;

  assert.equal(await configuracao.verificarSlowMode({}, jid, participante, bot), true);
  assert.equal(await configuracao.verificarSlowMode({}, jid, participante, bot), false);
});

test('Anti-Flood limita somente depois de ultrapassar a quantidade configurada', async () => {
  const jid = group();
  config.antiFloodAtivo = true;

  assert.equal(await configuracao.verificarAntiFlood({}, jid, participante, bot), false);
  assert.equal(await configuracao.verificarAntiFlood({}, jid, participante, bot), false);
  assert.equal(await configuracao.verificarAntiFlood({}, jid, participante, bot), true);
});

test('falha ao consultar permissões deixa a proteção temporariamente permissiva', async () => {
  const jid = group();
  config.slowModeAtivo = true;
  config.antiFloodAtivo = true;
  metadata = new Error('WhatsApp indisponível');

  assert.equal(await configuracao.verificarSlowMode({}, jid, participante, bot), true);
  assert.equal(await configuracao.verificarAntiFlood({}, jid, participante, bot), false);
  assert.equal(metadataCalls, 1, 'a falha de permissão é armazenada no cache por pouco tempo');
});
