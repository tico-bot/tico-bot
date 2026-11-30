'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const LidMapping = require('../../models/LidMapping');
const Usuario = require('../../models/Usuario');
const { handleRelacionamento } = require('./index');

const senderLid = '104535947214891@lid';
const senderPn = '5561999999999@s.whatsapp.net';
const targetPn = '5511999999999@s.whatsapp.net';

function createMessage(group, participant, mentionedJid) {
  const text = '/namorar @' + mentionedJid.split('@')[0];
  const content = {
    extendedTextMessage: {
      text,
      contextInfo: { mentionedJid: [mentionedJid] },
    },
  };
  return {
    msg: { key: { remoteJid: group, participant }, message: content },
    content,
  };
}

test('não permite namorar a si mesmo quando a mensagem chega como LID e a menção como PN', async () => {
  const group = '120363000000000001@g.us';
  global._groupMetadataCache?.delete(group);
  const replies = [];
  const sock = {
    async groupMetadata() {
      return {
        participants: [{ id: senderLid, lid: senderLid, pn: senderPn, admin: 'admin' }],
      };
    },
    async sendMessage(_jid, payload) { replies.push(payload); },
    getName() { return 'Rafa'; },
  };
  const { msg, content } = createMessage(group, senderLid, senderPn);
  const relacionamentos = new Map();
  const pedidosPendentes = new Map();

  await handleRelacionamento(
    sock, msg, content, group, 'Rafa', 'namoro',
    relacionamentos, pedidosPendentes, {}
  );

  assert.equal(pedidosPendentes.size, 0);
  assert.match(replies.at(-1).text, /Narcisista|Casamento consigo mesmo|Auto-sabotagem/i);
});

test('não confunde duas pessoas distintas mesmo com vínculo PN/LID antigo incorreto e nomes iguais', async t => {
  const group = '120363000000000002@g.us';
  global._groupMetadataCache?.delete(group);

  const originalLidFindOne = LidMapping.findOne;
  const originalLidFind = LidMapping.find;
  const originalUsuarioFindOne = Usuario.findOne;
  // Simula um vínculo antigo incorreto entre o LID do remetente e o PN do alvo.
  LidMapping.findOne = () => ({
    lean: async () => ({ lid: senderLid, pn: targetPn }),
  });
  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [{ lid: senderLid, pn: targetPn }],
  });
  Usuario.findOne = () => ({ lean: async () => null });
  t.after(() => {
    LidMapping.findOne = originalLidFindOne;
    LidMapping.find = originalLidFind;
    Usuario.findOne = originalUsuarioFindOne;
  });

  const replies = [];
  const sock = {
    async groupMetadata() {
      return {
        participants: [
          { id: senderLid, lid: senderLid, pn: senderPn, admin: 'admin' },
          { id: targetPn, pn: targetPn, admin: null },
        ],
      };
    },
    async sendMessage(_jid, payload) { replies.push(payload); },
    getName(jid) { return jid === targetPn ? 'Rafa' : null; },
  };
  const { msg, content } = createMessage(group, senderLid, targetPn);
  const pedidosPendentes = new Map();
  t.after(() => {
    for (const request of pedidosPendentes.values()) {
      if (request.timer) clearTimeout(request.timer);
    }
    pedidosPendentes.clear();
  });

  await handleRelacionamento(
    sock, msg, content, group, 'Rafa', 'namoro',
    new Map(), pedidosPendentes, {}
  );

  assert.equal(pedidosPendentes.size, 1);
  const pedido = pedidosPendentes.get(targetPn);
  assert.ok(pedido);
  const resposta = replies.at(-1);
  const caption = resposta.caption || resposta.text;
  assert.ok(caption.includes('Rafa') && caption.includes('a pessoa marcada') && caption.includes('em namoro!'));
  assert.equal(caption.includes('Rafa está pedindo *Rafa*'), false);
});
