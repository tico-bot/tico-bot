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

test('o banimento de contingência aceita confirmação por PN quando o JID principal validado é LID', async () => {
  const lid = '123456789012345@lid';
  const pn = participant;
  const observedMessage = {
    key: { remoteJid: group, participant: lid, id: 'sentinela-delete-failure' },
  };
  const sock = createSocket({ removalResponse: [{ jid: pn, status: 200 }] });
  sock.sendMessage = async (_jid, payload, options) => {
    sock.calls.push({
      type: payload?.delete ? 'delete' : 'message',
      payload,
      options,
    });
    if (payload?.delete) throw new Error('a mensagem não está disponível para apagar');
    return {};
  };

  const result = await applyCombinedModerationConsequences({
    sock,
    msg: observedMessage,
    jid: group,
    requests: [{
      handled: true,
      source: 'anti-link',
      mode: 'adv_del',
      filterTitle: 'Anti-Link',
      participantJid: lid,
      participant: {
        id: lid,
        verifiedIdentity: {
          participantJid: lid,
          participantJids: [lid, pn],
          pnJid: pn,
          lidJid: lid,
        },
      },
      banOnDeleteFailure: true,
    }],
  });

  assert.equal(result.mode, 'adv_del');
  assert.equal(result.result.banFallbackAttempted, true);
  assert.equal(result.result.removed, true);
  assert.equal(result.result.deleted, false);
  assert.deepEqual(sock.calls.map(call => call.type), ['delete', 'remove', 'message']);
  assert.match(sock.calls[2].payload.text, /foi removido/);
  assert.match(sock.calls[2].payload.text, /não consegui apagar/);
});

test('sem sinalização da Sentinela, falha de exclusão não altera a consequência configurada', async () => {
  const sock = createSocket();
  sock.sendMessage = async (_jid, payload) => {
    sock.calls.push({ type: payload?.delete ? 'delete' : 'message', payload });
    if (payload?.delete) throw new Error('exclusão indisponível');
    return {};
  };

  const result = await applyCombinedModerationConsequences({
    sock,
    msg,
    jid: group,
    requests: [{
      handled: true,
      source: 'anti-link',
      mode: 'adv_del',
      filterTitle: 'Anti-Link',
      participantJid: participant,
      participant: { id: participant },
    }],
  });

  assert.equal(result.mode, 'adv_del');
  assert.equal(result.result.banFallbackAttempted, false);
  assert.equal(result.result.removed, false);
  assert.deepEqual(sock.calls.map(call => call.type), ['delete', 'message']);
});


const { createAntiLinkAuditLogger } = require('../../../src/services/tico-security/anti-link-audit');

test('moderação combinada preserva a correlação recebida do Anti-Link até às consequências do Tico principal', async () => {
  const records = [];
  const antiLinkAudit = createAntiLinkAuditLogger({
    BotLog: {
      db: { readyState: 1 },
      create: record => {
        records.push(record);
        return Promise.resolve(record);
      },
    },
    logger: { warn() {} },
    enabled: true,
  });
  const auditContext = {
    incidenteId: 'al-combinado-001',
    correlacaoId: 'wa-combinado-001',
    mensagemId: msg.key.id,
    grupoJid: group,
    recebidoEm: new Date('2026-12-26T05:00:00.000Z'),
    tiposMensagem: ['conversation'],
    correlacaoConfiavel: true,
    origemSocket: 'sentinela',
  };
  const sock = createSocket();

  const result = await applyCombinedModerationConsequences({
    sock,
    msg,
    jid: group,
    requests: [
      {
        handled: true,
        source: 'anti-link',
        filterSources: ['anti-link'],
        mode: 'adv',
        filterTitle: 'Anti-Link',
        participantJid: participant,
        participant: { id: participant },
        antiLinkAudit,
        auditContext,
      },
      {
        handled: true,
        source: 'content-filters',
        mode: 'del',
        filterTitle: 'Anti-Conteúdo',
        participantJid: participant,
        participant: { id: participant },
      },
    ],
  });

  assert.equal(result.mode, 'adv_del');
  assert.deepEqual(sock.calls.map(call => call.type), ['delete', 'message']);

  const events = records.map(record => record.auditoriaAntiLink);
  const request = events.find(event =>
    event.etapa === 'decisao' && event.moderacao?.estado === 'solicitada'
  );
  const deletion = events.find(event =>
    event.etapa === 'exclusao' && event.moderacao?.estado === 'concluida'
  );
  const warning = events.find(event =>
    event.moderacao?.operacao === 'advertir' && event.moderacao?.estado === 'concluida'
  );

  assert.ok(request);
  assert.deepEqual(request.moderacao.fontesFiltros, ['anti-link', 'content-filters']);
  assert.ok(deletion);
  assert.ok(warning);
  for (const event of [request, deletion, warning]) {
    assert.equal(event.incidenteId, auditContext.incidenteId);
    assert.equal(event.correlacaoId, auditContext.correlacaoId);
    assert.equal(event.origemSocket, 'sentinela');
    assert.equal(event.ator, 'tico-principal');
  }
});
