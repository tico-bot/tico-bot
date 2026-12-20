'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MODES,
  normalizeModerationMode,
  parseModerationModeArgument,
  describeModerationMode,
  applyModerationConsequence,
} = require('../../../src/services/tico-security/moderation-consequence');

const group = '120363000000000000@g.us';
const participant = '5511999999999@s.whatsapp.net';
const msg = { key: { remoteJid: group, id: 'message-1', participant } };

function criarSocket({ removalResponse } = {}) {
  const calls = [];
  const deleteCalls = [];
  return {
    calls,
    deleteCalls,
    async sendMessage(jid, payload, options) {
      calls.push(payload?.delete ? 'delete' : 'message');
      if (payload?.delete) deleteCalls.push({ jid, options });
      return {};
    },
    async groupParticipantsUpdate(_jid, participants, action) {
      calls.push(action);
      return removalResponse ?? participants.map(jid => ({ jid, status: 200 }));
    },
  };
}

test('reconhece os quatro modos de consequência e aliases', () => {
  assert.deepEqual(MODES, ['del', 'adv', 'ban', 'adv_del']);
  assert.equal(parseModerationModeArgument('del'), 'del');
  assert.equal(parseModerationModeArgument('adv'), 'adv');
  assert.equal(parseModerationModeArgument('ban'), 'ban');
  assert.equal(parseModerationModeArgument('adv del'), 'adv_del');
  assert.equal(parseModerationModeArgument('del adv'), 'adv_del');
  assert.equal(parseModerationModeArgument('qualquer coisa'), null);
  assert.equal(normalizeModerationMode('inválido', 'ban'), 'ban');
  assert.match(describeModerationMode('adv_del'), /Advertir e apagar/);
});

test('del apaga somente a mensagem', async () => {
  const sock = criarSocket();
  const result = await applyModerationConsequence({ sock, msg, jid: group, mode: 'del' });

  assert.deepEqual(sock.calls, ['delete']);
  assert.deepEqual(sock.deleteCalls, [{ jid: group, options: undefined }]);
  assert.equal(result.deleted, true);
  assert.equal(result.warned, false);
  assert.equal(result.removed, false);
});

test('Status de grupo usa a opção especial do Baileys ao apagar', async () => {
  const sock = criarSocket();
  const statusMsg = {
    key: { remoteJid: group, id: 'group-status-1', participant },
  };
  const result = await applyModerationConsequence({
    sock, msg: statusMsg, jid: group, mode: 'del', groupStatus: true,
  });

  assert.deepEqual(sock.calls, ['delete']);
  assert.deepEqual(sock.deleteCalls, [{ jid: group, options: { groupStatus: true } }]);
  assert.equal(result.deleted, true);
});

test('adv del apaga Status de grupo com o contexto especial e também adverte', async () => {
  const sock = criarSocket();
  const statusMsg = { key: { remoteJid: group, id: 'group-status-adv', participant } };
  const result = await applyModerationConsequence({
    sock, msg: statusMsg, jid: group, mode: 'adv_del', groupStatus: true,
    warningText: 'Advertência de Status',
  });

  assert.deepEqual(sock.calls, ['delete', 'message']);
  assert.deepEqual(sock.deleteCalls, [{ jid: group, options: { groupStatus: true } }]);
  assert.equal(result.deleted, true);
  assert.equal(result.warned, true);
});

test('ban apaga Status de grupo com o contexto especial depois da remoção', async () => {
  const sock = criarSocket();
  const statusMsg = { key: { remoteJid: group, id: 'group-status-ban', participant } };
  const result = await applyModerationConsequence({
    sock, msg: statusMsg, jid: group, mode: 'ban', groupStatus: true,
    participantJid: participant,
  });

  assert.deepEqual(sock.calls, ['remove', 'delete']);
  assert.deepEqual(sock.deleteCalls, [{ jid: group, options: { groupStatus: true } }]);
  assert.equal(result.removed, true);
  assert.equal(result.deleted, true);
});

test('Status de grupo não é apagado quando a chave pertence a outro grupo', async () => {
  const sock = criarSocket();
  const statusMsg = {
    key: { remoteJid: '120363000000000099@g.us', id: 'wrong-group-status', participant },
  };
  const result = await applyModerationConsequence({
    sock, msg: statusMsg, jid: group, mode: 'del', groupStatus: true,
  });

  assert.deepEqual(sock.calls, []);
  assert.equal(result.deleted, false);
  assert.equal(result.failures.length, 1);
});

test('adv envia apenas a advertência', async () => {
  const sock = criarSocket();
  const result = await applyModerationConsequence({
    sock, msg, jid: group, mode: 'adv', warningText: 'Advertência de teste',
    mentions: [participant],
  });

  assert.deepEqual(sock.calls, ['message']);
  assert.equal(result.warned, true);
  assert.equal(result.deleted, false);
  assert.equal(result.removed, false);
});

test('ban remove o participante e apaga a mensagem sem advertência', async () => {
  const sock = criarSocket();
  const result = await applyModerationConsequence({
    sock, msg, jid: group, mode: 'ban', participantJid: participant,
  });

  assert.deepEqual(sock.calls, ['remove', 'delete']);
  assert.equal(result.removed, true);
  assert.equal(result.deleted, true);
  assert.equal(result.warned, false);
});

test('adv del adverte e apaga sem banir', async () => {
  const sock = criarSocket();
  const result = await applyModerationConsequence({
    sock, msg, jid: group, mode: 'adv del', warningText: 'Advertência de teste',
  });

  assert.deepEqual(sock.calls, ['delete', 'message']);
  assert.equal(result.deleted, true);
  assert.equal(result.warned, true);
  assert.equal(result.removed, false);
});

test('ban não declara remoção quando o WhatsApp devolve falha, mas ainda apaga', async () => {
  const sock = criarSocket({ removalResponse: [{ jid: participant, status: 403 }] });
  const result = await applyModerationConsequence({
    sock, msg, jid: group, mode: 'ban', participantJid: participant,
  });

  assert.deepEqual(sock.calls, ['remove', 'delete']);
  assert.equal(result.removed, false);
  assert.equal(result.deleted, true);
  assert.equal(result.failures.length, 1);
});
