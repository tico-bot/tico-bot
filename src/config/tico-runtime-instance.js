'use strict';

const path = require('node:path');

const DEFAULT_PRIMARY_MONGO_URI = 'mongodb://127.0.0.1:27017/piroquinhas';
const INSTANCE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{2,79}$/i;

function extrairNomeBanco(uri) {
  if (typeof uri !== 'string' || !uri.trim()) return null;
  try {
    const parsed = new URL(uri.trim());
    if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) return null;
    const name = parsed.pathname.replace(/^\/+/, '').split('/')[0];
    return name ? decodeURIComponent(name) : null;
  } catch {
    return null;
  }
}

function getSecondaryInstanceId(env = process.env) {
  const instanceId = String(env.TICO_INSTANCE_ID || '').trim();
  if (!INSTANCE_ID_PATTERN.test(instanceId)) {
    throw new Error('TICO_INSTANCE_ID é obrigatório no modo secundário e deve conter 3 a 80 caracteres alfanuméricos, hífen ou sublinhado.');
  }
  return instanceId.toLowerCase();
}

function resolveTicoInstanceConfig(env = process.env) {
  const role = String(env.TICO_INSTANCE_ROLE || 'primary').trim().toLowerCase();
  if (!['primary', 'secondary'].includes(role)) {
    throw new Error('TICO_INSTANCE_ROLE aceita somente primary ou secondary.');
  }

  const primaryMongoUri = String(
    env.MONGO_URI || env.MONGODB_URI || DEFAULT_PRIMARY_MONGO_URI
  ).trim();

  if (role === 'primary') {
    return Object.freeze({
      role,
      instanceId: 'primary',
      mongoUri: primaryMongoUri,
      authNamespace: '',
      lockId: 'bot-instance-lock',
      dataFileSuffix: '',
      sessionDirectory: 'session',
      qrCodeFile: 'qrcode.png',
    });
  }

  const instanceId = getSecondaryInstanceId(env);
  const secondaryMongoUri = String(env.TICO_SECONDARY_MONGO_URI || '').trim();
  if (!secondaryMongoUri) {
    throw new Error('TICO_SECONDARY_MONGO_URI é obrigatório para iniciar um número secundário.');
  }

  const primaryDatabaseName = extrairNomeBanco(primaryMongoUri);
  const secondaryDatabaseName = extrairNomeBanco(secondaryMongoUri);
  if (!primaryDatabaseName || !secondaryDatabaseName) {
    throw new Error('As URIs MongoDB principal e secundária precisam indicar explicitamente seus bancos.');
  }
  if (primaryDatabaseName === secondaryDatabaseName) {
    throw new Error('O número secundário não pode utilizar o banco atual do número principal.');
  }

  return Object.freeze({
    role,
    instanceId,
    mongoUri: secondaryMongoUri,
    primaryDatabaseName,
    secondaryDatabaseName,
    authNamespace: instanceId + ':',
    lockId: 'bot-instance-lock:' + instanceId,
    dataFileSuffix: '.' + instanceId,
    sessionDirectory: path.join('tico-vip-comunidade', 'instances', instanceId, 'session'),
    qrCodeFile: path.join('tico-vip-comunidade', 'instances', instanceId, 'qrcode.png'),
  });
}

function resolveInstanceScopedPath(baseDirectory, fileName, env = process.env) {
  const role = String(env.TICO_INSTANCE_ROLE || 'primary').trim().toLowerCase();
  if (role !== 'secondary') {
    return path.resolve(baseDirectory, fileName);
  }
  const instanceId = getSecondaryInstanceId(env);
  return path.resolve(baseDirectory, 'tico-vip-comunidade', 'instances', instanceId, fileName);
}

module.exports = {
  DEFAULT_PRIMARY_MONGO_URI,
  INSTANCE_ID_PATTERN,
  extrairNomeBanco,
  getSecondaryInstanceId,
  resolveTicoInstanceConfig,
  resolveInstanceScopedPath,
};
