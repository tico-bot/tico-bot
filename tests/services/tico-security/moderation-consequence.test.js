'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MODES,
  normalizeModerationMode,
  parseModerationModeArgument,
  describeModerationMode,
  sendModerationNotification,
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


const { createAntiLinkAuditLogger } = require('../../../src/services/tico-security/anti-link-audit');

function criarAuditoriaDeTeste() {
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
    incidenteId: 'al-incidente-moderacao-01',
    correlacaoId: 'wa-correlacao-moderacao-01',
    mensagemId: msg.key.id,
    grupoJid: group,
    recebidoEm: new Date('2026-12-26T05:00:00.000Z'),
    tiposMensagem: ['conversation'],
    correlacaoConfiavel: true,
    origemSocket: 'sentinela',
  };
  return { antiLinkAudit, auditContext, records };
}

test('auditoria correlaciona pedido, tentativa, exclusão e advertência sem guardar payload ou JID', async () => {
  const sock = criarSocket();
  sock.sendMessage = async (_jid, payload) => {
    sock.calls.push(payload?.delete ? 'delete' : 'message');
    return { key: { id: payload?.delete ? 'delete-response-123' : 'warning-response-456' } };
  };
  const audit = criarAuditoriaDeTeste();

  const result = await applyModerationConsequence({
    sock,
    msg,
    jid: group,
    mode: 'adv_del',
    participantJid: participant,
    participantAlternateJids: [],
    warningText: 'texto confidencial da advertência',
    mentions: [participant],
    antiLinkAudit: audit.antiLinkAudit,
    auditContext: audit.auditContext,
    filterSources: ['anti-link', 'anti-link-grupos'],
  });

  assert.equal(result.deleted, true);
  assert.equal(result.warned, true);

  const events = audit.records.map(record => record.auditoriaAntiLink);
  const request = events.find(event =>
    event.etapa === 'decisao' && event.moderacao?.estado === 'solicitada'
  );
  const deleteResult = events.find(event =>
    event.etapa === 'exclusao' && event.moderacao?.estado === 'concluida'
  );
  const warningResult = events.find(event =>
    event.etapa === 'notificacao' &&
    event.moderacao?.operacao === 'advertir' &&
    event.moderacao?.estado === 'concluida'
  );
  const final = events.find(event => event.moderacao?.consequenciaFinal);

  assert.ok(request);
  assert.equal(request.moderacao.modoSolicitado, 'adv_del');
  assert.deepEqual(request.moderacao.fontesFiltros, ['anti-link', 'anti-link-grupos']);
  assert.ok(deleteResult);
  assert.equal(deleteResult.moderacao.respostaRecebida, true);
  assert.match(deleteResult.moderacao.idRespostaHash, /^[a-f0-9]{32}$/);
  assert.ok(warningResult);
  assert.equal(warningResult.moderacao.operacao, 'advertir');
  assert.equal(warningResult.origemSocket, 'sentinela');
  assert.equal(warningResult.ator, 'tico-principal');
  assert.equal(final.moderacao.consequenciaFinal, 'mensagem-apagada-e-advertencia-enviada');

  const serialized = JSON.stringify(audit.records);
  assert.equal(serialized.includes(participant), false);
  assert.equal(serialized.includes('texto confidencial da advertência'), false);
  assert.equal(serialized.includes('delete-response-123'), false);
  assert.equal(serialized.includes('warning-response-456'), false);
});

test('auditoria só confirma remoção quando a resposta corresponde à identidade PN/LID validada', async () => {
  const lid = '123456789012345@lid';
  const pn = participant;
  const sock = criarSocket({ removalResponse: [{ jid: pn, status: 200 }] });
  const audit = criarAuditoriaDeTeste();

  const result = await applyModerationConsequence({
    sock,
    msg,
    jid: group,
    mode: 'ban',
    participantJid: lid,
    participantAlternateJids: [lid, pn],
    antiLinkAudit: audit.antiLinkAudit,
    auditContext: audit.auditContext,
    filterSources: ['anti-link'],
  });

  assert.equal(result.removed, true);
  const removal = audit.records.map(record => record.auditoriaAntiLink).find(event =>
    event.etapa === 'remocao' && event.moderacao?.estado === 'confirmada'
  );
  assert.ok(removal);
  assert.equal(removal.moderacao.alvoTipo, 'lid');
  assert.equal(removal.moderacao.codigoResposta, '200');
  assert.equal(removal.moderacao.alvoCorrespondenteResposta, true);
  assert.equal(removal.moderacao.confirmadoPeloWhatsapp, true);
});

test('resposta 2xx de outro participante não confirma remoção e fica registada como não confirmada', async () => {
  const other = '5511777777777@s.whatsapp.net';
  const sock = criarSocket({ removalResponse: [{ jid: other, status: 200 }] });
  const audit = criarAuditoriaDeTeste();

  const result = await applyModerationConsequence({
    sock,
    msg,
    jid: group,
    mode: 'ban',
    participantJid: participant,
    participantAlternateJids: [participant],
    antiLinkAudit: audit.antiLinkAudit,
    auditContext: audit.auditContext,
    filterSources: ['anti-link'],
  });

  assert.equal(result.removed, false);
  const removal = audit.records.map(record => record.auditoriaAntiLink).find(event =>
    event.etapa === 'remocao' && event.moderacao?.estado === 'nao-confirmada'
  );
  assert.ok(removal);
  assert.equal(removal.resultado, 'nao-confirmado');
  assert.equal(removal.moderacao.codigoResposta, '200');
  assert.equal(removal.moderacao.alvoCorrespondenteResposta, false);
  assert.equal(removal.moderacao.confirmadoPeloWhatsapp, false);
  assert.equal(JSON.stringify(audit.records).includes(other), false);
});

test('fallback de remoção é auditado como contingência e permanece não confirmado após resposta incompatível', async () => {
  const other = '5511666666666@s.whatsapp.net';
  const sock = criarSocket({ removalResponse: [{ jid: other, status: 200 }] });
  sock.sendMessage = async (_jid, payload) => {
    sock.calls.push(payload?.delete ? 'delete' : 'message');
    if (payload?.delete) throw new Error('não disponível');
    return {};
  };
  const audit = criarAuditoriaDeTeste();

  const result = await applyModerationConsequence({
    sock,
    msg,
    jid: group,
    mode: 'adv_del',
    participantJid: participant,
    participantAlternateJids: [participant],
    banOnDeleteFailure: true,
    antiLinkAudit: audit.antiLinkAudit,
    auditContext: audit.auditContext,
    filterSources: ['anti-link'],
  });

  assert.equal(result.banFallbackAttempted, true);
  assert.equal(result.removed, false);
  assert.equal(result.warned, true);
  const removal = audit.records.map(record => record.auditoriaAntiLink).find(event =>
    event.etapa === 'remocao' && event.moderacao?.contingencia === true &&
    event.moderacao?.estado === 'nao-confirmada'
  );
  assert.ok(removal);
  assert.equal(removal.moderacao.confirmadoPeloWhatsapp, false);
  assert.equal(removal.moderacao.modoSolicitado, 'adv_del');
  assert.equal(removal.moderacao.modoExecutado, 'ban');
});

test('falha ao enviar advertência é registada como falha, sem declarar envio', async () => {
  const sock = criarSocket();
  sock.sendMessage = async (_jid, payload) => {
    sock.calls.push(payload?.delete ? 'delete' : 'message');
    throw new Error('erro de envio simulado');
  };
  const audit = criarAuditoriaDeTeste();

  const result = await applyModerationConsequence({
    sock,
    msg,
    jid: group,
    mode: 'adv',
    participantJid: participant,
    antiLinkAudit: audit.antiLinkAudit,
    auditContext: audit.auditContext,
    filterSources: ['anti-link'],
  });

  assert.equal(result.warned, false);
  const warning = audit.records.map(record => record.auditoriaAntiLink).find(event =>
    event.moderacao?.operacao === 'advertir' && event.moderacao?.tentativa === true &&
    event.moderacao?.estado === 'falhou'
  );
  assert.ok(warning);
  assert.equal(warning.resultado, 'falha');
  assert.equal(warning.moderacao.respostaRecebida, false);
  assert.equal(warning.moderacao.confirmadoPeloWhatsapp, null);
});


test('notificação posterior à moderação regista o envio concluído sem guardar texto ou JID', async () => {
  const audit = criarAuditoriaDeTeste();
  let sends = 0;

  const result = await sendModerationNotification({
    send: async () => {
      sends += 1;
      return { key: { id: 'admin-notice-private-id' } };
    },
    antiLinkAudit: audit.antiLinkAudit,
    auditContext: audit.auditContext,
    mode: 'ban',
    filterSources: ['anti-link'],
    participantJid: participant,
    reason: 'notificacao-de-remocao-confirmada',
  });

  assert.equal(result.sent, true);
  assert.equal(sends, 1);
  const notification = audit.records.map(record => record.auditoriaAntiLink).find(event =>
    event.moderacao?.operacao === 'notificar' && event.moderacao?.estado === 'concluida'
  );
  assert.ok(notification);
  assert.equal(notification.resultado, 'sucesso');
  assert.equal(notification.moderacao.respostaRecebida, true);
  assert.equal(notification.moderacao.confirmadoPeloWhatsapp, null);
  const serialized = JSON.stringify(audit.records);
  assert.equal(serialized.includes(participant), false);
  assert.equal(serialized.includes('admin-notice-private-id'), false);
});

test('falha da notificação posterior à remoção é registada sem alegar que o alerta foi enviado', async () => {
  const audit = criarAuditoriaDeTeste();
  const result = await sendModerationNotification({
    send: async () => {
      throw new Error('erro de notificação que não deve ser persistido');
    },
    antiLinkAudit: audit.antiLinkAudit,
    auditContext: audit.auditContext,
    mode: 'ban',
    filterSources: ['anti-link'],
    participantJid: participant,
    reason: 'notificacao-de-remocao-confirmada',
  });

  assert.equal(result.sent, false);
  const notification = audit.records.map(record => record.auditoriaAntiLink).find(event =>
    event.moderacao?.operacao === 'notificar' && event.moderacao?.estado === 'falhou'
  );
  assert.ok(notification);
  assert.equal(notification.resultado, 'falha');
  assert.equal(notification.moderacao.respostaRecebida, false);
  const serialized = JSON.stringify(audit.records);
  assert.equal(serialized.includes('erro de notificação que não deve ser persistido'), false);
  assert.equal(serialized.includes(participant), false);
});
