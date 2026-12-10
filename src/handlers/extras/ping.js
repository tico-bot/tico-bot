'use strict';

const os = require('node:os');
const { performance } = require('node:perf_hooks');
const mongoose = require('mongoose');
const { enviarMensagemSemCartao } = require('../diversao/tico-ui');

const BYTE = 1024;
const MEGABYTE = BYTE ** 2;
const GIGABYTE = BYTE ** 3;

function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value >= GIGABYTE) return (value / GIGABYTE).toFixed(2) + ' GB';
  return (value / MEGABYTE).toFixed(2) + ' MB';
}

function formatUptime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;

  return [
    days + 'd',
    String(hours).padStart(2, '0') + 'h',
    String(minutes).padStart(2, '0') + 'm',
    String(remainingSeconds).padStart(2, '0') + 's',
  ].join(' ');
}

function totalCommandsExecuted(cmdCount) {
  const values = cmdCount instanceof Map
    ? [...cmdCount.values()]
    : (cmdCount && typeof cmdCount === 'object' ? Object.values(cmdCount) : []);

  return values.reduce((sum, value) => {
    const count = Number(value);
    return sum + (Number.isFinite(count) && count > 0 ? count : 0);
  }, 0);
}

async function getGroupCount(sock) {
  if (typeof sock?.groupFetchAllParticipating !== 'function') return null;

  try {
    const groups = await sock.groupFetchAllParticipating();
    return Object.keys(groups || {}).filter(jid =>
      typeof jid === 'string' && jid.endsWith('@g.us')
    ).length;
  } catch {
    return null;
  }
}

/**
 * Mede a latência de uma operação ping no MongoDB.
 * Não representa o RTT da conexão WhatsApp.
 */
async function getMongoLatency() {
  const database = mongoose.connection?.db;
  if (!database || typeof database.admin !== 'function') return null;

  try {
    const startedAt = performance.now();
    await database.admin().ping();
    return Math.max(0, Math.round(performance.now() - startedAt));
  } catch {
    return null;
  }
}

async function handleBotPing(sock, msg, jid, cmdCount) {
  const startedAt = performance.now();
  const [groupCount, mongoLatency] = await Promise.all([
    getGroupCount(sock),
    getMongoLatency(),
  ]);
  const elapsedSeconds = Math.max(0, (performance.now() - startedAt) / 1000);
  const memory = process.memoryUsage();

  const lines = [
    `> ⚡ *velocidade* ~ *${elapsedSeconds.toFixed(3)}* segundos`,
    `> 🌐 *atraso* ~ *${mongoLatency === null ? 'indisponível' : mongoLatency + ' ms'}*`,
    `> 📁 *ram total* ~ *${formatBytes(os.totalmem())}*`,
    `> 📉 *ram usada* ~ *${formatBytes(memory.rss)}*`,
    `> 🤖 *grupos* ~ *${groupCount === null ? '—' : groupCount}*`,
    `> 📋 *comandos* ~ *${totalCommandsExecuted(cmdCount).toLocaleString('pt-BR')}*`,
    `> ⏱ *tempo online* ~ *${formatUptime(process.uptime())}*`,
  ];

  const options = msg ? { quoted: msg } : {};
  await enviarMensagemSemCartao(sock, jid, { text: lines.join('\n') }, options);
}

module.exports = {
  handleBotPing,
  _helpers: {
    formatBytes,
    formatUptime,
    totalCommandsExecuted,
    getGroupCount,
    getMongoLatency,
  },
};
