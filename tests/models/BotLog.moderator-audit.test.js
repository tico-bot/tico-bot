'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const BotLog = require('../../src/models/BotLog');

function criarLogModerador(overrides = {}) {
  return new BotLog({
    tipo: 'cmd',
    mensagem: 'Auditoria de moderadores — permissao-utilizada — autorizada',
    comando: 'mute',
    usuario: '5511888888888@s.whatsapp.net',
    grupo: '120363999999999999@g.us',
    origem: 'tico-moderadores',
    auditoriaModerador: {
      versao: 1,
      evento: 'permissao-utilizada',
      papelAtor: 'moderador',
      comando: 'mute',
      operacao: 'individual',
      resultado: 'autorizada',
      motivo: 'permissao-do-cargo-validada',
      atorJid: '5511888888888@s.whatsapp.net',
      alvosJids: ['5511777777777@s.whatsapp.net'],
      ...overrides,
    },
  });
}

test('BotLog valida eventos de utilização de permissões dos moderadores', async () => {
  const log = criarLogModerador();
  await log.validate();

  assert.equal(log.auditoriaModerador.evento, 'permissao-utilizada');
  assert.equal(log.auditoriaModerador.fase, 'autorizacao');
  assert.equal(log.auditoriaModerador.atorJid, '5511888888888@s.whatsapp.net');
  assert.equal(log.auditoriaModerador.alvosJids[0], '5511777777777@s.whatsapp.net');
});

test('BotLog aceita concessão e revogação de cargo por administrador', async () => {
  for (const evento of ['cargo-concedido', 'cargo-removido']) {
    const log = criarLogModerador({
      evento,
      papelAtor: 'administrador',
      fase: 'execucao',
      comando: evento === 'cargo-concedido' ? 'promovermoderador' : 'rebaixarmoderador',
      operacao: 'manage',
      resultado: 'sucesso',
    });
    await log.validate();
    assert.equal(log.auditoriaModerador.evento, evento);
    assert.equal(log.auditoriaModerador.fase, 'execucao');
    assert.equal(log.auditoriaModerador.papelAtor, 'administrador');
  }
});

test('BotLog preserva compatibilidade com registos sem auditoria de moderadores', async () => {
  const log = new BotLog({ tipo: 'info', mensagem: 'Log geral sem auditoria' });
  await log.validate();
  assert.equal(log.auditoriaModerador, undefined);
});

test('BotLog rejeita resultado fora da enumeração da auditoria de moderadores', async () => {
  const log = criarLogModerador({ resultado: 'executado-sem-validacao' });
  await assert.rejects(log.validate());
});
