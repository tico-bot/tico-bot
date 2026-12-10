'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const mongoose = require('mongoose');
const { handleBotPing, _helpers } = require('./ping');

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

test('sums persisted command counts from a Map or object', () => {
  assert.equal(_helpers.totalCommandsExecuted(new Map([['a', 12], ['b', 3]])), 15);
  assert.equal(_helpers.totalCommandsExecuted({ a: 7, b: '4', invalid: 'x', negative: -5 }), 11);
  assert.equal(_helpers.totalCommandsExecuted(null), 0);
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

    await handleBotPing(sock, msg, 'test@g.us', new Map([
      ['user-a', 12],
      ['user-b', 3],
    ]));

    assert.ok(payload.text.includes('> ⚡ *velocidade* ~ *'));
    assert.ok(payload.text.includes('> 🌐 *atraso* ~ *'));
    assert.ok(payload.text.includes('> 📁 *ram total* ~ *'));
    assert.ok(payload.text.includes('> 📉 *ram usada* ~ *'));
    assert.ok(payload.text.includes('> 🤖 *grupos* ~ *2*'));
    assert.ok(payload.text.includes('> 📋 *comandos* ~ *15*'));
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

    await handleBotPing(sock, null, 'private@s.whatsapp.net', null);
    assert.ok(payload.text.includes('> 🌐 *atraso* ~ *indisponível*'));
    assert.ok(payload.text.includes('> 🤖 *grupos* ~ *—*'));
  } finally {
    mongoose.connection.db = originalDb;
  }
});
