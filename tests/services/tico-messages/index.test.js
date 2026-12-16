'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const messages = require('../../../src/services/tico-messages/index');
const formattingFacade = require('../../../src/utils/mensagens');
const socketFacade = require('../../../src/handlers/diversao/tico-ui');
const nativeFlowFacade = require('../../../src/handlers/utilidade/play-interactive');

test('Tico Messages publica a formatação e mantém a fachada antiga como alias', () => {
  assert.equal(messages.formatarCartaoTico, formattingFacade.formatarCartaoTico);
  assert.equal(messages.formatarMensagemGeral, formattingFacade.formatarMensagemGeral);
});

test('Tico Messages mantém o decorador de socket e o envio sem cartão', () => {
  assert.equal(messages.envolverSocketTico, socketFacade.envolverSocketTico);
  assert.equal(messages.enviarMensagemSemCartao, socketFacade.enviarMensagemSemCartao);
});

test('Tico Messages preserva a API Native Flow e os aliases históricos do /play', () => {
  assert.equal(messages.buildNativeFlowMessage, nativeFlowFacade.buildNativeFlowMessage);
  assert.equal(messages.extractInteractiveCommand, nativeFlowFacade.extractInteractiveCommand);
  assert.equal(messages.extractPlayInteractiveCommand, nativeFlowFacade.extractInteractiveCommand);
  assert.equal(messages.shouldProcessPlayInteractiveUpsert, nativeFlowFacade.shouldProcessInteractiveUpsert);
});
