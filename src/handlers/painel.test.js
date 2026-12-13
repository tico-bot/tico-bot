'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const identity = require('../utils/identity');
const publicApiTunnel = require('../utils/publicApiTunnel');
const AuthToken = require('../models/AuthToken');

const originals = {
  resolvePhoneAndJid: identity.resolvePhoneAndJid,
  resolveDisplayName: identity.resolveDisplayName,
  getPublicApiUrl: publicApiTunnel.getPublicApiUrl,
  createAuthToken: AuthToken.create,
};

let registroCriado = null;
let mensagemEnviada = null;

identity.resolvePhoneAndJid = async jid => ({
  resolvedJid: jid,
  pnJid: null,
  lidJid: jid.endsWith('@lid') ? jid : null,
  number: 'N/D',
  formattedNumber: 'N/D',
});
identity.resolveDisplayName = async () => 'Conta de teste';
publicApiTunnel.getPublicApiUrl = async () => 'https://example.trycloudflare.com/api';
AuthToken.create = async data => {
  registroCriado = data;
  return data;
};

const { handleMeuPainel } = require('./painel');

test.after(() => {
  identity.resolvePhoneAndJid = originals.resolvePhoneAndJid;
  identity.resolveDisplayName = originals.resolveDisplayName;
  publicApiTunnel.getPublicApiUrl = originals.getPublicApiUrl;
  AuthToken.create = originals.createAuthToken;
});

test('meupainel grava o PN fornecido pelo Baileys em vez do LID da mensagem', async () => {
  registroCriado = null;
  mensagemEnviada = null;

  const lid = '123456789012345@lid';
  const pn = '5511999999999@s.whatsapp.net';
  const chat = {
    async sendMessage(destination, payload) {
      mensagemEnviada = { destination, payload };
    },
  };
  const msg = {
    key: {
      remoteJid: lid,
      fromMe: false,
      senderPn: pn,
    },
    pushName: 'Conta de teste',
  };

  await handleMeuPainel(chat, msg, lid);

  assert.equal(registroCriado.idWhatsApp, pn);
  assert.equal(registroCriado.telefone, '5511999999999');
  assert.equal(mensagemEnviada.destination, lid);
  assert.match(mensagemEnviada.payload.text, /https:\/\/example\.trycloudflare\.com\/api\/q\//u);
});

test('meupainel preserva o LID quando o WhatsApp não fornece um PN confirmado', async () => {
  registroCriado = null;
  mensagemEnviada = null;

  const lid = '987654321098765@lid';
  const chat = {
    async sendMessage(destination, payload) {
      mensagemEnviada = { destination, payload };
    },
  };
  const msg = {
    key: {
      remoteJid: lid,
      fromMe: false,
      senderLid: lid,
    },
    pushName: 'Conta de teste',
  };

  await handleMeuPainel(chat, msg, lid);

  assert.equal(registroCriado.idWhatsApp, lid);
  assert.equal(registroCriado.telefone, 'N/D');
  assert.equal(mensagemEnviada.destination, lid);
});
