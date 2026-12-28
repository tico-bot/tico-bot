'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const LidMapping = require('../../../src/models/LidMapping');
const relacionamento = require('../../../src/handlers/relacionamento/index');
const { handleGroupParticipantLeave } = require('../../../src/handlers/relacionamento/extra');

const grupo = '120363000000000000@g.us';
const jidA = '5565999990000@s.whatsapp.net';
const jidB = '5511999990000@s.whatsapp.net';
const chave = [grupo, ...[jidA, jidB].sort()].join('|');

function criarRelMap() {
  return new Map([[chave, {
    idGrupo: grupo,
    jidA,
    jidB,
    nomeA: 'Alice',
    nomeB: 'Bruno',
    tipo: 'namoro',
    desde: new Date('2025-01-10T12:00:00.000Z'),
  }]]);
}

function mockIdentidade(t) {
  const original = LidMapping.find;
  LidMapping.find = () => ({ select() { return this; }, lean: async () => [] });
  t.after(() => { LidMapping.find = original; });
}

function guardarEstado(t) {
  const clearOriginal = relacionamento.clearCasamentoDb;
  const xpOriginal = relacionamento.xpCasais.get(chave);
  const bonusOriginal = relacionamento.xpBonus.get(chave);
  t.after(() => {
    relacionamento.clearCasamentoDb = clearOriginal;
    if (xpOriginal === undefined) relacionamento.xpCasais.delete(chave);
    else relacionamento.xpCasais.set(chave, xpOriginal);
    if (bonusOriginal === undefined) relacionamento.xpBonus.delete(chave);
    else relacionamento.xpBonus.set(chave, bonusOriginal);
  });
}

test('publica o handler de saída no módulo principal de relacionamentos', () => {
  assert.equal(typeof relacionamento.handleGroupParticipantLeave, 'function');
  assert.equal(typeof relacionamento.handleStatus, 'function');
});

test('encerra namoro quando um parceiro sai do grupo, limpa XP/bônus e avisa', async t => {
  mockIdentidade(t);
  guardarEstado(t);
  const relacionamentos = criarRelMap();
  const chamadasDb = [];
  const mensagens = [];
  relacionamento.clearCasamentoDb = async (...args) => { chamadasDb.push(args); };
  relacionamento.xpCasais.set(chave, 175);
  relacionamento.xpBonus.set(chave, { ativo: true, expiry: Date.now() + 60_000 });
  const sock = { async sendMessage(...args) { mensagens.push(args); } };

  const encerrados = await handleGroupParticipantLeave(sock, grupo, [jidA], 'leave', relacionamentos);

  assert.equal(encerrados, 1);
  assert.equal(relacionamentos.has(chave), false);
  assert.equal(relacionamento.xpCasais.has(chave), false);
  assert.equal(relacionamento.xpBonus.has(chave), false);
  assert.deepEqual(chamadasDb, [[jidA, jidB, grupo]]);
  assert.equal(mensagens.length, 1);
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /RELACIONAMENTO ENCERRADO/);
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /O namoro de \*Alice\* e \*Bruno\* foi encerrado automaticamente/);
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /Alice/);
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /Bruno/);
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /saiu do grupo/);
  assert.deepEqual(mensagens[0][1].mentions, [jidA, jidB]);
});

test('reconhece a saída pelo LID quando o relacionamento está registrado pelo PN', async t => {
  const originalFind = LidMapping.find;
  const lidA = '123456789012345@lid';
  const mapping = { lid: lidA, pn: jidA };
  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [mapping],
  });
  t.after(() => { LidMapping.find = originalFind; });
  guardarEstado(t);

  const relacionamentos = criarRelMap();
  let encerradoNoBanco = false;
  const mensagens = [];
  relacionamento.clearCasamentoDb = async () => { encerradoNoBanco = true; };
  const sock = { async sendMessage(...args) { mensagens.push(args); } };

  const encerrados = await handleGroupParticipantLeave(sock, grupo, [lidA], 'leave', relacionamentos);

  assert.equal(encerrados, 1);
  assert.equal(encerradoNoBanco, true);
  assert.equal(relacionamentos.has(chave), false);
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /Alice/);
});

test('encerra o vínculo também quando um parceiro é removido por administrador', async t => {
  mockIdentidade(t);
  guardarEstado(t);
  const relacionamentos = criarRelMap();
  const mensagens = [];
  relacionamento.clearCasamentoDb = async () => {};
  const sock = { async sendMessage(...args) { mensagens.push(args); } };

  const encerrados = await handleGroupParticipantLeave(sock, grupo, [jidB], 'remove', relacionamentos);

  assert.equal(encerrados, 1);
  assert.equal(relacionamentos.has(chave), false);
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /Bruno.*foi removido\(a\) do grupo/);
});

test('não encerra relacionamento se o participante sair de outro grupo', async t => {
  guardarEstado(t);
  const relacionamentos = criarRelMap();
  let chamadasDb = 0;
  relacionamento.clearCasamentoDb = async () => { chamadasDb += 1; };
  const sock = { async sendMessage() { assert.fail('Não deveria avisar outro grupo.'); } };

  const encerrados = await handleGroupParticipantLeave(sock, '120363999999999999@g.us', [jidA], 'leave', relacionamentos);

  assert.equal(encerrados, 0);
  assert.equal(chamadasDb, 0);
  assert.equal(relacionamentos.has(chave), true);
});

test('mantém relacionamento ativo e não anuncia término se o banco falhar', async t => {
  mockIdentidade(t);
  guardarEstado(t);
  const relacionamentos = criarRelMap();
  let mensagens = 0;
  relacionamento.clearCasamentoDb = async () => { throw new Error('database unavailable'); };
  const sock = { async sendMessage() { mensagens += 1; } };

  const encerrados = await handleGroupParticipantLeave(sock, grupo, [jidA], 'leave', relacionamentos);

  assert.equal(encerrados, 0);
  assert.equal(relacionamentos.has(chave), true);
  assert.equal(mensagens, 0);
});
