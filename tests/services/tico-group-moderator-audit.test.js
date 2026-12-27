'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createGroupModeratorAudit,
} = require('../../src/services/tico-group-moderator-audit');

const GROUP = '120363999999999999@g.us';
const ADMIN = '5511999999999@s.whatsapp.net';
const MOD = '5511888888888@s.whatsapp.net';
const MEMBER = '5511777777777@s.whatsapp.net';

test('auditoria de moderadores persiste actor, grupo, alvo, comando e resultado', async () => {
  const writes = [];
  const audit = createGroupModeratorAudit({
    BotLog: {
      async create(document) {
        writes.push(document);
        return document;
      },
    },
    now: () => new Date('2026-12-27T12:00:00.000Z'),
  });

  const saved = await audit.registrarAuditoriaModerador({
    evento: 'permissao-utilizada',
    grupoJid: GROUP,
    atorJid: MOD,
    papelAtor: 'moderador',
    alvoJids: [MEMBER, MEMBER],
    comando: '!mute',
    operacao: 'individual',
    resultado: 'autorizada',
    motivo: 'permissao-do-cargo-validada',
  });

  assert.equal(saved, true);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].tipo, 'cmd');
  assert.equal(writes[0].usuario, MOD);
  assert.equal(writes[0].grupo, GROUP);
  assert.equal(writes[0].origem, 'tico-moderadores');
  assert.equal(writes[0].comando, 'mute');
  assert.deepEqual(writes[0].auditoriaModerador.alvosJids, [MEMBER]);
  assert.equal(writes[0].auditoriaModerador.atorJid, MOD);
  assert.equal(writes[0].auditoriaModerador.resultado, 'autorizada');
  assert.equal(writes[0].auditoriaModerador.fase, 'autorizacao');
});

test('auditoria classifica uma tentativa de operação em massa negada como aviso', async () => {
  const writes = [];
  const audit = createGroupModeratorAudit({
    BotLog: { create: async document => writes.push(document) },
  });

  await audit.registrarAuditoriaModerador({
    evento: 'permissao-utilizada',
    grupoJid: GROUP,
    atorJid: MOD,
    papelAtor: 'moderador',
    comando: 'ban',
    operacao: 'mass',
    fase: 'execucao',
    resultado: 'negada',
    motivo: 'operacao-em-massa-exclusiva-de-administradores',
  });

  assert.equal(writes[0].tipo, 'warn');
  assert.equal(writes[0].auditoriaModerador.operacao, 'mass');
  assert.equal(writes[0].auditoriaModerador.resultado, 'negada');
});

test('auditoria rejeita grupo e evento inválidos sem escrever no BotLog', async () => {
  let writes = 0;
  const audit = createGroupModeratorAudit({
    BotLog: { create: async () => { writes += 1; } },
  });

  assert.equal(await audit.registrarAuditoriaModerador({
    evento: 'cargo-concedido',
    grupoJid: '5511999999999@s.whatsapp.net',
    atorJid: ADMIN,
    papelAtor: 'administrador',
    operacao: 'manage',
    resultado: 'sucesso',
  }), false);

  assert.equal(await audit.registrarAuditoriaModerador({
    evento: 'evento-desconhecido',
    grupoJid: GROUP,
    atorJid: ADMIN,
    papelAtor: 'administrador',
    operacao: 'manage',
    resultado: 'sucesso',
  }), false);

  assert.equal(writes, 0);
});

test('falha de persistência da auditoria não interrompe a operação do bot', async () => {
  const errors = [];
  const audit = createGroupModeratorAudit({
    BotLog: { create: async () => { throw new Error('Mongo indisponível'); } },
    logger: { error: (...args) => errors.push(args) },
  });

  const saved = await audit.registrarAuditoriaModerador({
    evento: 'cargo-removido',
    grupoJid: GROUP,
    atorJid: ADMIN,
    papelAtor: 'administrador',
    alvoJids: [MOD],
    comando: 'rebaixarmoderador',
    operacao: 'manage',
    resultado: 'sucesso',
  });

  assert.equal(saved, false);
  assert.equal(errors.length, 1);
});
