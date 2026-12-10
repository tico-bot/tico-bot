'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const GrupoConfig = require('../../models/GrupoConfig');
const CarteiraGrupo = require('../../models/CarteiraGrupo');
const router = require('../../router');
const { handleBotToggle } = require('./configuracao');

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
  return { async sendMessage(_jid, payload) { response = payload; } };
}

function assertCabecalhoCompacto(texto, titulo) {
  const linhas = texto.split(/\r?\n/u);
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  const margemMinima = 7;
  const molduraBase = `┏${'┉'.repeat(margemMinima)}${ornamento}${'┉'.repeat(margemMinima)}┓`;
  const extensao = Math.ceil(Math.max(0, stringWidth(titulo) - stringWidth(molduraBase)) / 2);
  const margem = '┉'.repeat(margemMinima + extensao);
  const molduraSuperior = `┏${margem}${ornamento}${margem}┓`;
  const molduraInferior = `┗${margem}${ornamento}${margem}┛`;

  assert.equal(linhas[0], molduraSuperior);
  assert.equal(linhas[1], titulo);
  assert.equal(linhas[2], molduraInferior);
  assert.ok(stringWidth(linhas[0]) >= stringWidth(titulo));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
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
  assert.match(response.text, /Bot desligado neste grupo/);
  assertCabecalhoCompacto(response.text, '┋✦ 🔕 BOT DESLIGADO ✦');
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
  assert.match(response.text, /Bot ligado neste grupo/);
  assertCabecalhoCompacto(response.text, '┋✦ 🤖 BOT LIGADO ✦');
});

test('non-admins cannot change the group bot state', async () => {
  await handleBotToggle(socket(), msg, group, 'off', false);

  assert.equal(configUpdate, null);
  assert.equal(walletsUpdate, null);
  assert.equal(invalidated, null);
  assert.match(response.text, /Apenas administradores/);
  assertCabecalhoCompacto(response.text, '┋✦ 🔒 ACESSO RESTRITO ✦');
  assert.doesNotMatch(response.text, /┋✦﹝/);
});

test('bot without arguments shows the compact control header and both options', async () => {
  await handleBotToggle(socket(), msg, group, '', true);

  assertCabecalhoCompacto(response.text, '┋✦ 🤖 CONTROLE DO BOT ✦');
  assert.match(response.text, /!bot on — ativar o bot/u);
  assert.match(response.text, /!bot off — desativar o bot/u);
});

test('repeated bot state uses a slightly wider compact header when needed', async () => {
  currentConfig = { botAtivo: false };
  await handleBotToggle(socket(), msg, group, 'off', true);

  assert.match(response.text, /já está desativado/u);
  assertCabecalhoCompacto(response.text, '┋✦ 🔕 BOT JÁ ESTÁ DESLIGADO ✦');
});
