'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createFigurinhaPermissionGuard,
} = require('../../../src/handlers/grupo/figurinha-permissoes');

const GROUP = '120363111111111111@g.us';
const MODERATOR = '5511999999999@s.whatsapp.net';
const ALTERNATE = '123456789012345@lid';

test('valida o comando e escopo e audita a utilização do moderador', async () => {
  const permissionCalls = [];
  const auditEntries = [];
  const verify = createFigurinhaPermissionGuard({
    getGroupCommandPermissionStatus: async options => {
      permissionCalls.push(options);
      return { allowed: true, isAdmin: false, isModerator: true };
    },
    registerAudit: async entry => { auditEntries.push(entry); return true; },
    getAlternates: () => [ALTERNATE],
  });
  const sock = {};
  const msg = { key: { participant: MODERATOR } };

  const result = await verify({
    sock, msg, jid: GROUP, command: 'rmfig', operation: 'individual',
  });

  assert.equal(result.permitido, true);
  assert.equal(result.isModerator, true);
  assert.deepEqual(permissionCalls, [{
    sock,
    groupJid: GROUP,
    userJid: MODERATOR,
    alternateJids: [ALTERNATE],
    command: 'rmfig',
    operation: 'individual',
  }]);
  assert.deepEqual(auditEntries, [{
    evento: 'permissao-utilizada',
    grupoJid: GROUP,
    atorJid: MODERATOR,
    papelAtor: 'moderador',
    comando: 'rmfig',
    operacao: 'individual',
    resultado: 'autorizada',
    motivo: 'permissao-de-gestao-de-figurinhas-validada',
  }]);
});

test('regista tentativas negadas do moderador sem conceder acesso', async () => {
  const auditEntries = [];
  const verify = createFigurinhaPermissionGuard({
    getGroupCommandPermissionStatus: async () => ({
      allowed: false, isAdmin: false, isModerator: true,
    }),
    registerAudit: async entry => { auditEntries.push(entry); },
    getAlternates: () => [],
  });

  const result = await verify({
    sock: {},
    msg: { key: { participant: MODERATOR } },
    jid: GROUP,
    command: 'rmfig',
    operation: 'mass',
  });

  assert.equal(result.permitido, false);
  assert.equal(result.motivo, 'permissao');
  assert.equal(auditEntries[0].resultado, 'negada');
});

test('não audita administradores como moderadores e rejeita uso fora de grupos', async () => {
  const auditEntries = [];
  let permissionCalls = 0;
  const verify = createFigurinhaPermissionGuard({
    getGroupCommandPermissionStatus: async () => {
      permissionCalls += 1;
      return { allowed: true, isAdmin: true, isModerator: false };
    },
    registerAudit: async entry => { auditEntries.push(entry); },
    getAlternates: () => [],
  });

  const adminResult = await verify({
    sock: {},
    msg: { key: { participant: MODERATOR } },
    jid: GROUP,
    command: 'permfig',
    operation: 'individual',
  });
  const privateResult = await verify({
    sock: {},
    msg: { key: { participant: MODERATOR } },
    jid: '5511888888888@s.whatsapp.net',
    command: 'permfig',
    operation: 'individual',
  });

  assert.equal(adminResult.permitido, true);
  assert.equal(privateResult.permitido, false);
  assert.equal(privateResult.motivo, 'grupo');
  assert.equal(permissionCalls, 1);
  assert.equal(auditEntries.length, 0);
});
