'use strict';
require('../../helpers/group-moderation-store').install();
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateParticipantResults, verifiedAliasesByTarget } = require('../../../src/utils/groups/participant-operation-result');
const { avaliarResultadoRemocao } = require('../../../src/handlers/grupo/moderacao/resultados');
const { avaliarResultadoRemocaoGrupo } = require('../../../src/utils/group-rate-limits');
const { responseConfirmsRemoval } = require('../../../src/services/tico-security/moderation-consequence');
const { handleBan } = require('../../../src/handlers/grupo/moderacao');

const PN = '5511000000042@s.whatsapp.net';
const LID = '123456789012345@lid';
const OTHER = '5511888888888@s.whatsapp.net';
const OTHER_LID = '123456789012346@lid';
const GROUP = '120363000001234567@g.us';
const ADMIN = '5511999999999@s.whatsapp.net';
const BOT = '5511777777777@s.whatsapp.net';

function serverResponse(status = '200', withPhone = true) {
  return [{ status, jid: LID, ...(withPhone ? { phoneNumber: PN } : {}),
    content: { tag: 'participant', attrs: { jid: LID, ...(withPhone ? { phone_number: PN } : {}) } } }];
}

test('Baileys returns LID plus phoneNumber and PN requests are recognized in every parser', () => {
  const response = serverResponse();
  assert.equal(avaliarResultadoRemocao(response, [PN])[0].ok, true);
  assert.equal(avaliarResultadoRemocaoGrupo(response, PN).confirmado, true);
  assert.equal(responseConfirmsRemoval(response, PN), true);
  assert.equal(avaliarResultadoRemocao(serverResponse('403'), [PN])[0].ok, false);
  assert.equal(avaliarResultadoRemocao([{status:200,jid:LID,content:{tag:'participant',attrs:{jid:LID,phone_number:PN}}}], [PN])[0].ok, true);
});

test('verified metadata bridges a response containing only a LID; missing or ambiguous aliases cannot', () => {
  const metadata = { participants: [{ id: LID, phoneNumber: PN }] };
  const aliasesByJid = verifiedAliasesByTarget(metadata, [PN]);
  assert.equal(evaluateParticipantResults(serverResponse('200', false), [PN], { aliasesByJid })[0].confirmed, true);
  assert.equal(evaluateParticipantResults(serverResponse('200', false), [PN])[0].confirmed, false);
  const ambiguous = verifiedAliasesByTarget({ participants: [...metadata.participants, { id: OTHER_LID, phoneNumber: PN }] }, [PN]);
  assert.equal(ambiguous.has(PN), false);
});

test('response for another member, duplicate/contradictory response and mixed batch cannot create success', () => {
  assert.equal(avaliarResultadoRemocaoGrupo([{ jid: OTHER, status: 200 }], PN).confirmado, false);
  assert.equal(responseConfirmsRemoval([{ jid: OTHER, status: 200 }], PN), false);
  assert.equal(avaliarResultadoRemocao([{ jid: PN, status: 403 }, { jid: PN, status: 200 }], [PN])[0].ok, false);
  assert.equal(avaliarResultadoRemocao([{ jid: OTHER, phoneNumber: PN, status: 200 }], [PN])[0].ok, false);
  assert.deepEqual(avaliarResultadoRemocao([{ jid: LID, phoneNumber: PN, status: '200' }, { jid: OTHER_LID, phoneNumber: OTHER, status: '403' }], [OTHER, PN]).map(item => item.ok), [false, true]);
  assert.deepEqual(avaliarResultadoRemocao([{ status: 200 }, { status: 200 }], [OTHER, PN]).map(item => item.ok), [false, false]);
  assert.equal(avaliarResultadoRemocao([{ jid: OTHER, phoneNumber: PN, status: 200 }], [OTHER, PN]).some(item=>item.ok), false);
});

test('/ban recognizes the exact installed Baileys LID/PN shape without announcing failure', async t => {
  const fs = require('node:fs');
  const original = fs.promises.readFile;
  fs.promises.readFile = async () => Buffer.from('mock-media');
  t.after(() => { fs.promises.readFile = original; });
  global._groupMetadataCache?.delete(GROUP);
  const replies = [];
  const updates = [];
  const participants = [{ id: ADMIN, admin: 'admin' }, { id: LID, phoneNumber: PN, admin: null }];
  const sock = {
    groupMetadata: async () => ({ participants }),
    groupParticipantsUpdate: async (_group, jids, action) => { updates.push({ jids, action }); return serverResponse(); },
    sendMessage: async (_jid, message) => { replies.push(message); },
  };
  const msg = { key: { remoteJid: GROUP, participant: ADMIN }, message: {} };
  const content = { extendedTextMessage: { text: '/ban @5511000000042', contextInfo: { mentionedJid: [PN] } } };
  await handleBan(sock, msg, content, GROUP, BOT, {});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(updates.length, 1);
  assert.equal(updates[0].action, 'remove');
  assert.ok(replies.some(message => /BANIDO|banido/.test(message.caption || message.text || '')));
  assert.equal(replies.some(message => /NÃO CONFIRMADA|não consegui confirmar/i.test(message.text || '')), false);
});

test('conflicting error in the binary node or absent explicit status never confirms removal', () => {
  const conflict = [{ jid: PN, status: '200', content: { attrs: { jid: PN, error: '403' } } }];
  assert.equal(avaliarResultadoRemocao(conflict, [PN])[0].ok, false);
  assert.equal(avaliarResultadoRemocaoGrupo(conflict, PN).status, '403');
  assert.equal(responseConfirmsRemoval(conflict, PN), false);
  assert.equal(avaliarResultadoRemocao([{ jid: PN, content: { attrs: { jid: PN, error: '200' } } }], [PN])[0].ok, false);
  assert.equal(avaliarResultadoRemocao([{ jid: PN, content: { attrs: { jid: PN } } }], [PN])[0].ok, false);
});
