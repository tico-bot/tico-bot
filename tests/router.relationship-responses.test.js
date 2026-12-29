'use strict';
require('./helpers/group-moderation-store').install();

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('../src/router');
const relacionamentoHandler = require('../src/handlers/relacionamento');
const Usuario = require('../src/models/Usuario');

test('roteador encaminha resposta textual "sim" ao pedido pendente após resolver identidade', async t => {
  const sender = '5511999999999@s.whatsapp.net';
  const calls = [];
  const originals = {
    findOne: Usuario.findOne,
    hasPending: relacionamentoHandler.hasPendingRequestForMessage,
    accept: relacionamentoHandler.handleEuAceito,
    reject: relacionamentoHandler.handleEuRecuso,
  };

  Usuario.findOne = () => ({
    select() { return this; },
    lean: async () => null,
  });
  relacionamentoHandler.hasPendingRequestForMessage = async (...args) => {
    calls.push(['lookup', ...args]);
    return true;
  };
  relacionamentoHandler.handleEuAceito = async (...args) => {
    calls.push(['accept', ...args]);
  };
  relacionamentoHandler.handleEuRecuso = async (...args) => {
    calls.push(['reject', ...args]);
  };

  t.after(() => {
    Usuario.findOne = originals.findOne;
    relacionamentoHandler.hasPendingRequestForMessage = originals.hasPending;
    relacionamentoHandler.handleEuAceito = originals.accept;
    relacionamentoHandler.handleEuRecuso = originals.reject;
  });

  const msg = {
    key: {
      remoteJid: sender,
      fromMe: false,
      id: 'relationship-text-reply-test',
    },
    pushName: 'Destinatário',
    message: { conversation: 'sim' },
  };
  const sock = {
    getName() { return 'Destinatário'; },
    async sendMessage() {},
  };

  await router.handleMessage(sock, msg);

  assert.equal(calls[0]?.[0], 'lookup');
  assert.equal(calls[0]?.[1], sender);
  assert.equal(calls[0]?.[2], msg);
  assert.equal(calls[1]?.[0], 'accept');
  assert.equal(calls.some(call => call[0] === 'reject'), false);
});
