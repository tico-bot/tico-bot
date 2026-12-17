'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { unwrapMessageContent } = require('../../src/utils/message-content');

test('desembrulha os formatos de visualização única usados pelo WhatsApp', () => {
  const image = { imageMessage: { caption: '!s' } };
  for (const field of ['viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension']) {
    assert.equal(unwrapMessageContent({ [field]: { message: image } }), image, field);
  }
});

test('desembrulha envelopes temporários e de visualização única aninhados', () => {
  const image = { imageMessage: { caption: '!s' } };
  const message = {
    ephemeralMessage: {
      message: {
        viewOnceMessageV2: {
          message: image,
        },
      },
    },
  };

  assert.equal(unwrapMessageContent(message), image);
});

test('desembrulha envelopes adicionais usados pelo Baileys', () => {
  const nativeInvite = { groupInviteMessage: { inviteCode: 'NativeInvite_123456' } };

  for (const field of ['documentWithCaptionMessage', 'editedMessage', 'associatedChildMessage', 'pollCreationOptionImageMessage', 'groupStatusMessage', 'groupStatusMessageV2', 'deviceSentMessage', 'lottieStickerMessage', 'spoilerMessage', 'botInvokeMessage', 'groupMentionedMessage', 'botForwardedMessage', 'eventCoverImage', 'statusMentionMessage', 'groupStatusMentionMessage']) {
    assert.equal(
      unwrapMessageContent({ [field]: { message: nativeInvite } }),
      nativeInvite,
      field
    );
  }

  const nestedInvite = {
    associatedChildMessage: {
      message: {
        ephemeralMessage: {
          message: {
            groupStatusMessageV2: {
              message: {
                editedMessage: { message: nativeInvite },
              },
            },
          },
        },
      },
    },
  };
  assert.equal(unwrapMessageContent(nestedInvite), nativeInvite);
});

test('preserva mensagens comuns e entradas vazias', () => {
  const regular = { imageMessage: { caption: '!s' } };
  assert.equal(unwrapMessageContent(regular), regular);
  assert.equal(unwrapMessageContent(null), null);
  assert.equal(unwrapMessageContent(undefined), undefined);
});

test('conta mensagens reais de texto, mídia, stickers e reações', () => {
  const { isCountableMessageContent } = require('../../src/utils/message-content');
  for (const content of [
    { conversation: 'Olá' },
    { extendedTextMessage: { text: 'Olá' } },
    { imageMessage: { caption: 'foto' } },
    { videoMessage: {} },
    { audioMessage: {} },
    { stickerMessage: {} },
    { reactionMessage: {} },
    { pollUpdateMessage: {} },
  ]) {
    assert.equal(isCountableMessageContent(content), true);
  }
});

test('ignora eventos internos e mensagens sem conteúdo enviado pelo usuário', () => {
  const { isCountableMessageContent } = require('../../src/utils/message-content');
  for (const content of [
    null,
    {},
    { conversation: '   ' },
    { protocolMessage: { type: 0 } },
    { senderKeyDistributionMessage: {} },
    { messageContextInfo: {} },
    { protocolMessage: {}, messageContextInfo: {} },
  ]) {
    assert.equal(isCountableMessageContent(content), false);
  }
});

test('conta conteúdo quando metadados acompanham a mensagem', () => {
  const { isCountableMessageContent } = require('../../src/utils/message-content');
  assert.equal(isCountableMessageContent({
    messageContextInfo: {},
    extendedTextMessage: { text: 'mensagem real' },
  }), true);
});
