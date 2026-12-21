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

  for (const field of ['documentWithCaptionMessage', 'editedMessage', 'associatedChildMessage', 'audioStickerMessage', 'pollCreationOptionImageMessage', 'groupStatusMessage', 'groupStatusMessageV2', 'deviceSentMessage', 'lottieStickerMessage', 'spoilerMessage', 'botInvokeMessage', 'groupMentionedMessage', 'botForwardedMessage', 'eventCoverImage', 'statusMentionMessage', 'groupStatusMentionMessage']) {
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

test('identifica reacções normais, cifradas e dentro de envelopes', () => {
  const { isReactionMessageContent } = require('../../src/utils/message-content');
  assert.equal(isReactionMessageContent({ reactionMessage: { text: '👍' } }), true);
  assert.equal(isReactionMessageContent({ encReactionMessage: { encPayload: Buffer.from('x') } }), true);
  assert.equal(isReactionMessageContent({
    ephemeralMessage: { message: { reactionMessage: { text: '❤️' } } },
  }), true);
  assert.equal(isReactionMessageContent({ conversation: 'Olá' }), false);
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


test('classifica imagem e vídeo instantâneos e preserva a figurinha com áudio', () => {
  const {
    classifyMessageTypes,
    unwrapMessageContent,
  } = require('../../src/utils/message-content');

  const instantMedia = classifyMessageTypes({
    instantImageMessage: { caption: 'imagem instantânea' },
    instantVideoMessage: { caption: 'vídeo instantâneo' },
  });
  assert.equal(instantMedia.has('image'), true);
  assert.equal(instantMedia.has('video'), true);

  const soundSticker = {
    audioStickerMessage: {
      message: {
        stickerMessage: {
          mimetype: 'image/webp',
          audioMessage: { mimetype: 'audio/ogg; codecs=opus' },
        },
      },
    },
  };
  assert.equal(unwrapMessageContent(soundSticker), soundSticker.audioStickerMessage.message);
  const stickerCategories = classifyMessageTypes(soundSticker);
  assert.equal(stickerCategories.has('sticker'), true);
  assert.equal(stickerCategories.has('audio'), false,
    'o áudio incorporado não deve transformar a figurinha em áudio avulso');
});

test('o caminho de compatibilidade messaging usa exatamente o classificador central', () => {
  const central = require('../../src/utils/message-content');
  const compatibility = require('../../src/utils/messaging/message-content');

  assert.equal(compatibility, central);
  assert.equal(compatibility.classifyMessageTypes, central.classifyMessageTypes);
  assert.equal(compatibility.unwrapMessageContent, central.unwrapMessageContent);
});

test('classifica figurinha com áudio aninhada em um WAMessage', () => {
  const { classifyMessageTypes } = require('../../src/utils/message-content');
  const wamessage = {
    key: { remoteJid: '120363000000000088@g.us', id: 'instant-media' },
    message: {
      ephemeralMessage: {
        message: {
          audioStickerMessage: {
            message: { stickerMessage: { audioMessage: { mimetype: 'audio/ogg' } } },
          },
        },
      },
    },
  };

  const categories = classifyMessageTypes(wamessage);
  assert.equal(categories.has('sticker'), true);
  assert.equal(categories.has('audio'), false);
});


test('desembrulha os containers adicionais reconhecidos pelo classificador de mídia do Baileys', () => {
  const { getMessageContentLayers } = require('../../src/utils/message-content');
  const video = { videoMessage: { mimetype: 'video/mp4' } };

  for (const field of ['questionMessage', 'questionReplyMessage', 'newsletterAdminProfileMessage']) {
    const wrapped = { [field]: { message: video } };
    assert.equal(unwrapMessageContent(wrapped), video, field);
    assert.equal(getMessageContentLayers(wrapped).length, 2, field);
  }
});

test('classifica cada mensagem recebida em uma única categoria de atividade', () => {
  const { classificarCategoriaAtividade } = require('../../src/utils/message-content');

  assert.equal(classificarCategoriaAtividade({ conversation: 'Olá' }), 'messages');
  assert.equal(classificarCategoriaAtividade({
    imageMessage: { caption: 'foto com legenda' },
  }), 'images');
  assert.equal(classificarCategoriaAtividade({
    videoMessage: { caption: 'vídeo com legenda' },
  }), 'videos');
  assert.equal(classificarCategoriaAtividade({ audioMessage: {} }), 'audios');
  assert.equal(classificarCategoriaAtividade({
    documentMessage: { mimetype: 'application/pdf', fileName: 'arquivo.pdf' },
  }), 'documents');
  assert.equal(classificarCategoriaAtividade({ stickerMessage: {} }), 'stickers');
  assert.equal(classificarCategoriaAtividade({ buttonsResponseMessage: { selectedButtonId: 'jogar' } }), 'interactions');
  assert.equal(classificarCategoriaAtividade({ locationMessage: {} }), 'other');
});

test('figurinhas com áudio incorporado continuam na categoria figurinhas', () => {
  const { classificarCategoriaAtividade } = require('../../src/utils/message-content');
  const mensagem = {
    audioStickerMessage: {
      message: {
        stickerMessage: { mimetype: 'image/webp' },
      },
    },
  };
  assert.equal(classificarCategoriaAtividade(mensagem), 'stickers');
});
