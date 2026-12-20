'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  applyCombinedModerationConsequences,
} = require('../../../src/services/tico-security/group-message-moderation');

const group = '120363000000000088@g.us';
const participant = '5511888888888@s.whatsapp.net';
const msg = { key: { remoteJid: group, participant, id: 'combined-message-1' } };

function createSocket({ removalResponse = [{ jid: participant, status: 200 }] } = {}) {
  const calls = [];
  return {
    calls,
    async sendMessage(_jid, payload, options) {
      calls.push({
        type: payload?.delete ? 'delete' : 'message',
        payload,
        options,
      });
      return {};
    },
    async groupParticipantsUpdate(_jid, participants, action) {
      calls.push({ type: action, participants });
      return removalResponse;
    },
  };
}

test('combina advertência do Anti-Link com exclusão de filtro de conteúdo em uma única execução', async () => {
  const sock = createSocket();
  const result = await applyCombinedModerationConsequences({
    sock,
    msg,
    jid: group,
    requests: [
      {
        handled: true,
        source: 'anti-link',
        mode: 'adv',
        filterTitle: 'Anti-Link',
        participantJid: participant,
        participant: { id: participant },
      },
      {
        handled: true,
        source: 'content-filters',
        mode: 'del',
        filterTitle: 'Anti-Vídeo',
        titles: ['Anti-Vídeo'],
        participantJid: participant,
        participant: { id: participant },
      },
    ],
  });

  assert.equal(result.handled, true);
  assert.equal(result.mode, 'adv_del');
  assert.deepEqual(sock.calls.map(call => call.type), ['delete', 'message']);
  assert.match(sock.calls[1].payload.text, /Anti-Link/);
  assert.match(sock.calls[1].payload.text, /Anti-Vídeo/);
});

test('banimento prevalece sobre os outros modos e remove/apaga apenas uma vez', async () => {
  const sock = createSocket();
  const result = await applyCombinedModerationConsequences({
    sock,
    msg,
    jid: group,
    requests: [
      {
        handled: true,
        source: 'anti-link',
        mode: 'adv',
        filterTitle: 'Anti-Link',
        participantJid: participant,
        participant: { id: participant },
      },
      {
        handled: true,
        source: 'content-filters',
        mode: 'ban',
        filterTitle: 'Anti-Vídeo',
        participantJid: participant,
        participant: { id: participant },
      },
    ],
  });

  assert.equal(result.mode, 'ban');
  assert.deepEqual(sock.calls.map(call => call.type), ['remove', 'delete', 'message']);
  assert.equal(sock.calls.filter(call => call.type === 'delete').length, 1);
  assert.equal(sock.calls.filter(call => call.type === 'remove').length, 1);
  assert.match(sock.calls[2].payload.text, /Anti-Link/);
  assert.match(sock.calls[2].payload.text, /Anti-Vídeo/);
});

test('deduplica rótulos e preserva o contexto especial de Status de grupo', async () => {
  const sock = createSocket();
  const statusMessage = { ...msg, isGroupStatus: true };
  const result = await applyCombinedModerationConsequences({
    sock,
    msg: statusMessage,
    jid: group,
    requests: [
      {
        handled: true,
        mode: 'del',
        filterTitle: 'Anti-Status do Grupo',
        participantJid: participant,
        groupStatus: true,
      },
      {
        handled: true,
        mode: 'del',
        filterTitle: 'Anti-Status do Grupo',
        titles: ['Anti-Status do Grupo'],
        participantJid: participant,
        groupStatus: true,
      },
    ],
  });

  assert.equal(result.mode, 'del');
  assert.equal(sock.calls.length, 1);
  assert.equal(sock.calls[0].type, 'delete');
  assert.deepEqual(sock.calls[0].options, { groupStatus: true });
});

test('não aplica punição se os filtros devolverem identidades validadas divergentes', async () => {
  const sock = createSocket();
  const result = await applyCombinedModerationConsequences({
    sock,
    msg,
    jid: group,
    requests: [
      { handled: true, mode: 'ban', filterTitle: 'Anti-Link', participantJid: participant },
      { handled: true, mode: 'del', filterTitle: 'Anti-Vídeo', participantJid: '5511777777777@s.whatsapp.net' },
    ],
  });

  assert.equal(result.handled, true);
  assert.equal(result.skipped, true);
  assert.deepEqual(sock.calls, []);
});
