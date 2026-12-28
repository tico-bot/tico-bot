'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertLinhaCompacta } = require('../../helpers/cabecalho-cartao');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const stringWidth = require('string-width');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const CarteiraGrupo = require('../../../src/models/CarteiraGrupo');
const router = require('../../../src/router');
const { envolverSocketTico } = require('../../../src/handlers/diversao/tico-ui');
const { handleBotToggle } = require('../../../src/handlers/grupo/configuracao');

const group = '120363000000000000@g.us';
const msg = { key: { remoteJid: group, participant: '5511999999999@s.whatsapp.net' } };
const originals = {
  findOne: GrupoConfig.findOne,
  groupConfigUpdate: GrupoConfig.findOneAndUpdate,
  walletsUpdate: CarteiraGrupo.updateMany,
  invalidate: router.invalidateGrupoConfigCache,
};

let currentConfig;
let configUpdate;
let walletsUpdate;
let invalidated;
let response;

GrupoConfig.findOne = () => ({ lean: async () => currentConfig });
GrupoConfig.findOneAndUpdate = async (...args) => {
  configUpdate = args;
  currentConfig = { ...currentConfig, botAtivo: args[1].$set.botAtivo };
  return {};
};
CarteiraGrupo.updateMany = async (...args) => {
  walletsUpdate = args;
  return { modifiedCount: 1 };
};
router.invalidateGrupoConfigCache = jid => { invalidated = jid; };

test.beforeEach(() => {
  currentConfig = { botAtivo: true };
  configUpdate = null;
  walletsUpdate = null;
  invalidated = null;
  response = null;
});

test.after(() => {
  GrupoConfig.findOne = originals.findOne;
  GrupoConfig.findOneAndUpdate = originals.groupConfigUpdate;
  CarteiraGrupo.updateMany = originals.walletsUpdate;
  router.invalidateGrupoConfigCache = originals.invalidate;
});

function socket() {
  // Replica o router: o handler recebe o socket com a formatação global do Tico.
  return envolverSocketTico({
    async sendMessage(_jid, payload) { response = payload; },
  });
}

function assertCabecalhoCompacto(texto, titulo) {
  const corpo = assertLinhaCompacta(texto, '┏━ ' + titulo + ' ━┓');
  assert.ok(corpo.every(linha => linha.startsWith('┋')));
  assert.doesNotMatch(texto, /⋆｡𖦹/u);
}
test('bot off saves the disabled state and immediately invalidates the router cache', async () => {
  await handleBotToggle(socket(), msg, group, 'off', true);

  assert.deepEqual(configUpdate, [
    { idGrupo: group },
    { $set: { idGrupo: group, botAtivo: false } },
    { upsert: true },
  ]);
  assert.deepEqual(walletsUpdate, [
    { idGrupo: group },
    { $set: { 'config.botAtivo': false, botAtivo: false } },
  ]);
  assert.equal(invalidated, group);
  assert.match(juntarContinuacoesVisuais(response.text), /Bot desligado neste grupo/);
  assertCabecalhoCompacto(response.text, '🔕 BOT DESLIGADO');
});

test('bot on restores the enabled state and immediately invalidates the router cache', async () => {
  currentConfig = { botAtivo: false };
  await handleBotToggle(socket(), msg, group, 'on', true);

  assert.deepEqual(configUpdate[1], { $set: { idGrupo: group, botAtivo: true } });
  assert.deepEqual(walletsUpdate, [
    { idGrupo: group },
    { $set: { 'config.botAtivo': true, botAtivo: true } },
  ]);
  assert.equal(invalidated, group);
  assert.match(juntarContinuacoesVisuais(response.text), /Bot ligado neste grupo/);
  assertCabecalhoCompacto(response.text, '🤖 BOT LIGADO');
});

test('non-admins cannot change the group bot state', async () => {
  await handleBotToggle(socket(), msg, group, 'off', false);

  assert.equal(configUpdate, null);
  assert.equal(walletsUpdate, null);
  assert.equal(invalidated, null);
  assert.match(juntarContinuacoesVisuais(response.text), /Apenas administradores/);
  assertCabecalhoCompacto(response.text, '🔒 ACESSO RESTRITO');
  assert.doesNotMatch(juntarContinuacoesVisuais(response.text), /┋✦﹝/);
});

test('bot without arguments shows the compact control header and both options', async () => {
  await handleBotToggle(socket(), msg, group, '', true);

  assertCabecalhoCompacto(response.text, '🤖 CONTROLE DO BOT');
  assert.match(juntarContinuacoesVisuais(response.text), /!bot on — ativar o bot/u);
  assert.match(juntarContinuacoesVisuais(response.text), /!bot off — desativar o bot/u);
});

test('repeated bot state uses a slightly wider compact header when needed', async () => {
  currentConfig = { botAtivo: false };
  await handleBotToggle(socket(), msg, group, 'off', true);

  assert.match(juntarContinuacoesVisuais(response.text), /já está desativado/u);
  assertCabecalhoCompacto(response.text, '🔕 BOT JÁ ESTÁ DESLIGADO');
});

test('repeating bot on returns the compact already-enabled card', async () => {
  await handleBotToggle(socket(), msg, group, 'on', true);

  assert.match(juntarContinuacoesVisuais(response.text), /já está ativo neste grupo/u);
  assertCabecalhoCompacto(response.text, '🤖 BOT JÁ ESTÁ LIGADO');
});

test('bot toggle outside a group returns the compact unavailable card', async () => {
  const privateJid = '5511999999999@s.whatsapp.net';
  await handleBotToggle(socket(), msg, privateJid, 'on', true);

  assert.equal(configUpdate, null);
  assert.equal(walletsUpdate, null);
  assert.match(juntarContinuacoesVisuais(response.text), /só pode ser usado em grupos/u);
  assertCabecalhoCompacto(response.text, '⚠️ COMANDO INDISPONÍVEL');
});

test('configuration write failure returns a compact error card', async () => {
  const originalUpdateMany = CarteiraGrupo.updateMany;
  const originalConsoleError = console.error;
  CarteiraGrupo.updateMany = async () => { throw new Error('falha simulada'); };
  console.error = () => {};

  try {
    await handleBotToggle(socket(), msg, group, 'off', true);
  } finally {
    CarteiraGrupo.updateMany = originalUpdateMany;
    console.error = originalConsoleError;
  }

  assert.match(juntarContinuacoesVisuais(response.text), /Não foi possível salvar a configuração/u);
  assertCabecalhoCompacto(response.text, '❌ FALHA AO ATUALIZAR');
});
