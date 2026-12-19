'use strict';

const { INSTANCE_ID_PATTERN } = require('../../config/tico-runtime-instance');
const { normalizarJid } = require('../../utils/identity/jid');

function normalizarInstanceId(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return normalized !== 'primary' && INSTANCE_ID_PATTERN.test(normalized) ? normalized : null;
}

function normalizarGroupId(value) {
  const jid = normalizarJid(value);
  return jid?.endsWith('@g.us') ? jid : null;
}

function normalizarHora(value) {
  const match = String(value || '').trim().match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  return match ? match[1] + ':' + match[2] : null;
}

function normalizarMensagem(value, maxLength = 1000) {
  const message = String(value ?? '').replace(/\r\n?/g, '\n').trim();
  if (!message || message.length > maxLength) return null;
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(message)) return null;
  return message;
}

function normalizarDias(values = []) {
  if (!Array.isArray(values)) return null;
  if (values.some(day => !Number.isInteger(day) || day < 0 || day > 6)) return null;
  const days = [...new Set(values)];
  return days.sort((a, b) => a - b);
}

function criarOccurrenceKey(local, time) {
  return String(local.iso) + ':' + String(time);
}

function isDue(schedule, local) {
  const currentTime = String(local.hora).padStart(2, '0') + ':' +
    String(local.minuto).padStart(2, '0');
  if (schedule.time !== currentTime) return false;
  const weekdays = Array.isArray(schedule.weekdays) ? schedule.weekdays : [];
  return weekdays.length === 0 || weekdays.includes(local.diaSemana);
}

async function resolveLean(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

module.exports = {
  normalizarInstanceId,
  normalizarGroupId,
  normalizarHora,
  normalizarMensagem,
  normalizarDias,
  criarOccurrenceKey,
  isDue,
  resolveLean,
};
