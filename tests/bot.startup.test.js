'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const startupSource = fs.readFileSync(path.resolve(__dirname, '../src/bot.js'), 'utf8');

test('startup does not overwrite persisted group XP/level activation', () => {
  assert.match(startupSource, /PetSpawn\.desativarTodosNoBoot\(\)/);
  assert.doesNotMatch(startupSource, /GrupoConfig\.desativarTodosNoBoot\(\)/);
  assert.doesNotMatch(startupSource, /CarteiraGrupo\.desativarXpTodosNoBoot\(\)/);
});

test('intervalos globais do processo são geridos pelo Tico Scheduler', () => {
  assert.match(startupSource, /require\('\.\/services\/tico-scheduler'\)/);
  assert.match(startupSource, /scheduleInterval\('billing-maintenance'/);
  assert.match(startupSource, /'download-temp-cleanup'/);
  assert.match(startupSource, /'group-sync'/);
  assert.match(startupSource, /ticoScheduler\.stopAll\(\)/);
  assert.doesNotMatch(startupSource, /billingSchedulerTimer/);
  const heartbeatIntervals = startupSource.match(/_instanceHeartbeatTimer\s*=\s*setInterval\(/gu) || [];
  assert.equal(heartbeatIntervals.length, 1);
  assert.doesNotMatch(
    startupSource.replace(/_instanceHeartbeatTimer\s*=\s*setInterval\(/u, ''),
    /setInterval\(/,
  );
});

test('o fluxo de messages.upsert é registado pelo Tico Runtime', () => {
  assert.match(startupSource, /registerMessageUpsertEvent\(sock/);
  assert.doesNotMatch(startupSource, /sock\.ev\.on\('messages\.upsert'/);
});

test('Tico Principal usa código de pareamento em vez de QR', () => {
  assert.match(startupSource, /normalizePairingPhoneNumber\(process\.env\.TICO_PRIMARY_PHONE_NUMBER\)/);
  assert.match(startupSource, /sock\.requestPairingCode\(pairingPhoneNumber\)/);
  assert.match(startupSource, /TICO PRINCIPAL — PAREAMENTO WHATSAPP/);

  const inicioHandler = startupSource.indexOf("sock.ev.on('connection.update'");
  const inicioFecho = startupSource.indexOf("if (connection === 'close')", inicioHandler);
  const handler = startupSource.slice(inicioHandler, inicioFecho);
  const inicioPrimario = handler.indexOf("if (TICO_INSTANCE_CONFIG.role === 'primary')");
  const inicioSecundario = handler.indexOf('📱 Escaneie o QR Code', inicioPrimario);
  const fluxoPrimario = handler.slice(inicioPrimario, inicioSecundario);
  const indiceQr = handler.indexOf('QRCode.toString', inicioSecundario);

  assert.notEqual(inicioPrimario, -1);
  assert.notEqual(inicioSecundario, -1);
  assert.doesNotMatch(fluxoPrimario, /QRCode\.toString/);
  assert.ok(indiceQr > inicioSecundario);
});

test('o código de pareamento do Tico Principal não inicia nem limpa a sessão automaticamente', () => {
  const inicioHandler = startupSource.indexOf("sock.ev.on('connection.update'");
  const inicioFecho = startupSource.indexOf("if (connection === 'close')", inicioHandler);
  const handler = startupSource.slice(inicioHandler, inicioFecho);

  assert.match(handler, /state\?\.creds\?\.registered !== true/);
  assert.match(handler, /TICO_PRIMARY_PHONE_NUMBER/);
  assert.doesNotMatch(handler, /clearMongoAuthState/);
});

test('Tico Principal aguarda a persistência das credenciais durante os encerramentos', () => {
  assert.match(startupSource, /const pendingPrimaryCredsSaves = new Set\(\)/);
  assert.match(startupSource, /while \(pendingPrimaryCredsSaves\.size > 0\)/);
  assert.match(startupSource, /pendingPrimaryCredsSaves\.add\(pendingSave\)/);
  assert.match(startupSource, /await waitForPrimaryCredsSaves\(\)/);
});

test('Tico Principal preserva as credenciais em loggedOut e não faz reset automático', () => {
  const inicioHandler = startupSource.indexOf("sock.ev.on('connection.update'");
  const inicioFecho = startupSource.indexOf("if (connection === 'open')", inicioHandler);
  const handler = startupSource.slice(inicioHandler, inicioFecho);
  const inicioLogout = handler.indexOf("if (logado)");
  const logoutBranch = handler.slice(inicioLogout);

  assert.notEqual(inicioLogout, -1);
  assert.match(logoutBranch, /credenciais do Tico Principal foram preservadas/);
  assert.match(logoutBranch, /Reconexão automática suspensa/);
  assert.doesNotMatch(logoutBranch, /clearMongoAuthState\(\)/);
});
