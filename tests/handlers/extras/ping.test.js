'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const mongoose = require('mongoose');
const { handleBotPing, _helpers } = require('../../../src/handlers/extras/ping');
const { getTotalCommands } = require('../../../src/services/tico-commands/public-catalog');

test('formats memory values in MB and GB', () => {
  assert.equal(_helpers.formatBytes(1024 ** 3), '1.00 GB');
  assert.equal(_helpers.formatBytes(512 * 1024 ** 2), '512.00 MB');
  assert.equal(_helpers.formatBytes(NaN), '—');
});

test('formats uptime with days, hours, minutes and seconds', () => {
  assert.equal(_helpers.formatUptime(90061), '1d 01h 01m 01s');
  assert.equal(_helpers.formatUptime(59), '0d 00h 00m 59s');
  assert.equal(_helpers.formatUptime(-2), '0d 00h 00m 00s');
});

test('reports the total number of available Tico commands, not usage counts', () => {
  assert.equal(_helpers.getTotalCommands, getTotalCommands);
  assert.ok(getTotalCommands() > 0);
});

test('counts only WhatsApp group JIDs', async () => {
  const sock = {
    groupFetchAllParticipating: async () => ({
      'one@g.us': {},
      'two@g.us': {},
      '5511999999999@s.whatsapp.net': {},
    }),
  };
  assert.equal(await _helpers.getGroupCount(sock), 2);
  assert.equal(await _helpers.getGroupCount({}), null);
});

test('sends the reference-style ping card with current metrics', async () => {
  const originalDb = mongoose.connection.db;
  mongoose.connection.db = {
    admin: () => ({ ping: async () => undefined }),
  };

  try {
    let payload;
    let options;
    const msg = { key: { remoteJid: 'test@g.us' } };
    const sock = {
      groupFetchAllParticipating: async () => ({
        'one@g.us': {},
        'two@g.us': {},
      }),
      sendMessage: async (_jid, message, sendOptions) => {
        payload = message;
        options = sendOptions;
      },
    };

    await handleBotPing(sock, msg, 'test@g.us');

    assert.ok(payload.text.includes('> ⚡ *resposta do diagnóstico* ~ *'));
    assert.ok(payload.text.includes('> 🌐 *latência* ~ *'));
    assert.ok(payload.text.includes('> 📁 *memória do sistema* ~ *'));
    assert.ok(payload.text.includes('> 📉 *RAM do processo* ~ *'));
    assert.ok(payload.text.includes('> 🤖 *grupos conectados* ~ *2*'));
    assert.ok(payload.text.includes('> 📋 *comandos* ~ *' + getTotalCommands().toLocaleString('pt-BR') + '*'));
    assert.ok(payload.text.includes('> ⏱ *tempo online* ~ *'));
    assert.ok(payload.text.includes(os.totalmem() >= 1024 ** 3 ? 'GB' : 'MB'));
    assert.equal(options.quoted, msg);
    assert.doesNotMatch(payload.text, /RISES|MD/);
    assert.equal(payload.text.split('\n').length, 7);
  } finally {
    mongoose.connection.db = originalDb;
  }
});

test('keeps the ping card usable when remote diagnostics are unavailable', async () => {
  const originalDb = mongoose.connection.db;
  mongoose.connection.db = null;

  try {
    let payload;
    const sock = {
      groupFetchAllParticipating: async () => { throw new Error('offline'); },
      sendMessage: async (_jid, message) => { payload = message; },
    };

    await handleBotPing(sock, null, 'private@s.whatsapp.net');
    assert.ok(payload.text.includes('> 🌐 *latência* ~ *indisponível*'));
    assert.ok(payload.text.includes('> 🤖 *grupos conectados* ~ *—*'));
    assert.ok(payload.text.includes('> 📋 *comandos* ~ *' + getTotalCommands().toLocaleString('pt-BR') + '*'));
  } finally {
    mongoose.connection.db = originalDb;
  }
});
