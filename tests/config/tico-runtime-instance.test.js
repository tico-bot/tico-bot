'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');

const {
  getSecondaryInstanceId,
  resolveInstanceScopedPath,
  resolveTicoInstanceConfig,
} = require('../../src/config/tico-runtime-instance');

test('mantém o modo principal e seus caminhos legados quando nenhuma instância é configurada', () => {
  const config = resolveTicoInstanceConfig({});
  assert.equal(config.role, 'primary');
  assert.equal(config.instanceId, 'primary');
  assert.equal(config.authNamespace, '');
  assert.equal(config.lockId, 'bot-instance-lock');
  assert.equal(config.dataFileSuffix, '');
  assert.equal(config.sessionDirectory, 'session');
  assert.equal(config.qrCodeFile, 'qrcode.png');
});

test('resolve instância secundária para o segundo banco e namespaces independentes', () => {
  const config = resolveTicoInstanceConfig({
    MONGO_URI: 'mongodb://localhost:27017/tico_principal',
    TICO_INSTANCE_ROLE: 'secondary',
    TICO_INSTANCE_ID: 'community-001',
    TICO_SECONDARY_MONGO_URI: 'mongodb://localhost:27017/tico_secundario',
  });
  assert.equal(config.role, 'secondary');
  assert.equal(config.instanceId, 'community-001');
  assert.equal(config.mongoUri, 'mongodb://localhost:27017/tico_secundario');
  assert.equal(config.authNamespace, 'community-001:');
  assert.equal(config.lockId, 'bot-instance-lock:community-001');
  assert.equal(config.dataFileSuffix, '.community-001');
  assert.equal(config.sessionDirectory, path.join('tico-vip-comunidade', 'instances', 'community-001', 'session'));
  assert.equal(config.qrCodeFile, path.join('tico-vip-comunidade', 'instances', 'community-001', 'qrcode.png'));
});

test('recusa instância secundária sem ID, sem URI ou apontando para o banco principal', () => {
  assert.throws(
    () => resolveTicoInstanceConfig({ TICO_INSTANCE_ROLE: 'secondary' }),
    /TICO_INSTANCE_ID/
  );
  assert.throws(
    () => resolveTicoInstanceConfig({
      TICO_INSTANCE_ROLE: 'secondary',
      TICO_INSTANCE_ID: 'community-001',
    }),
    /TICO_SECONDARY_MONGO_URI/
  );
  assert.throws(
    () => resolveTicoInstanceConfig({
      MONGO_URI: 'mongodb://localhost:27017/tico_principal',
      TICO_INSTANCE_ROLE: 'secondary',
      TICO_INSTANCE_ID: 'community-001',
      TICO_SECONDARY_MONGO_URI: 'mongodb://localhost:27017/tico_principal',
    }),
    /banco atual do número principal/
  );
});

test('valida IDs e gera caminhos locais separados sem modificar o caminho principal', () => {
  assert.equal(getSecondaryInstanceId({ TICO_INSTANCE_ID: 'Group_001' }), 'group_001');
  assert.throws(() => getSecondaryInstanceId({ TICO_INSTANCE_ID: '../session' }), /TICO_INSTANCE_ID/);
  assert.equal(
    resolveInstanceScopedPath('D:\\tico', 'data.json', {}),
    path.resolve('D:\\tico', 'data.json')
  );
  assert.equal(
    resolveInstanceScopedPath('D:\\tico', 'data.json', {
      TICO_INSTANCE_ROLE: 'secondary',
      TICO_INSTANCE_ID: 'community-001',
    }),
    path.resolve('D:\\tico', 'tico-vip-comunidade', 'instances', 'community-001', 'data.json')
  );
});
