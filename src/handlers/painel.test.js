'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const identity = require('../utils/identity');

const originals = {
  resolvePhoneAndJid: identity.resolvePhoneAndJid,
  resolveDisplayName: identity.resolveDisplayName,
};

let phoneResolutionCalls = 0;
let displayNameCalls = 0;

identity.resolvePhoneAndJid = async jid => {
  phoneResolutionCalls += 1;
  if (jid.endsWith('@lid')) {
    return {
      resolvedJid: '5511999999999@s.whatsapp.net',
      pnJid: '5511999999999@s.whatsapp.net',
      lidJid: jid,
      number: '5511999999999',
    };
  }
  return {
    resolvedJid: jid,
    pnJid: jid,
    lidJid: null,
    number: jid.split('@')[0],
  };
};
identity.resolveDisplayName = async () => {
  displayNameCalls += 1;
  return 'Conta de teste';
};

const { handleMeuPainel } = require('./painel');

test.after(() => {
  identity.resolvePhoneAndJid = originals.resolvePhoneAndJid;
  identity.resolveDisplayName = originals.resolveDisplayName;
});

function criarSocket() {
  const sent = [];
  return {
    sent,
    sock: {
      async sendMessage(destination, payload, options) {
        sent.push({ destination, payload, options });
      },
    },
  };
}

test('meupainel em grupo apenas avisa no próprio grupo e não tenta enviar privado', async () => {
  phoneResolutionCalls = 0;
  displayNameCalls = 0;
  const chat = criarSocket();
  const grupo = '120363000000000000@g.us';
  const msg = {
    key: {
      remoteJid: grupo,
      participant: '5511999999999@s.whatsapp.net',
      fromMe: false,
    },
    pushName: 'Conta de teste',
  };

  await handleMeuPainel(chat.sock, msg, grupo);

  assert.equal(chat.sent.length, 1);
  assert.equal(chat.sent[0].destination, grupo);
  assert.match(chat.sent[0].payload.text, /só funciona no privado/i);
  assert.equal(phoneResolutionCalls, 0);
  assert.equal(displayNameCalls, 0);
});

test('meupainel no privado envia o pré-cadastro somente na conversa atual', async () => {
  phoneResolutionCalls = 0;
  displayNameCalls = 0;
  const chat = criarSocket();
  const pn = '5511999999999@s.whatsapp.net';
  const msg = {
    key: { remoteJid: pn, fromMe: false },
    pushName: 'Conta de teste',
  };

  await handleMeuPainel(chat.sock, msg, pn);

  assert.equal(chat.sent.length, 1);
  assert.equal(chat.sent[0].destination, pn);
  assert.match(chat.sent[0].payload.text, /TICO • PRÉ-CADASTRO/);
  assert.match(chat.sent[0].payload.text, /nome=Conta\+de\+teste/);
  assert.match(chat.sent[0].payload.text, /telefone=5511999999999/);
  assert.equal(phoneResolutionCalls, 1);
  assert.equal(displayNameCalls, 1);
});

test('meupainel usa o vínculo central PN/LID fornecido pela identidade do WhatsApp', async () => {
  phoneResolutionCalls = 0;
  displayNameCalls = 0;
  const chat = criarSocket();
  const lid = '123456789012345@lid';
  const pn = '5511999999999@s.whatsapp.net';
  const msg = {
    key: {
      remoteJid: lid,
      fromMe: false,
      senderPn: pn,
    },
    pushName: 'Conta de teste',
  };

  await handleMeuPainel(chat.sock, msg, lid);

  assert.equal(chat.sent.length, 1);
  assert.equal(chat.sent[0].destination, lid);
  assert.match(chat.sent[0].payload.text, /telefone=5511999999999/);
  assert.equal(phoneResolutionCalls, 1);
  assert.equal(displayNameCalls, 1);
});
