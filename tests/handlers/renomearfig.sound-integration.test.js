'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const cacheFile = path.join(os.tmpdir(), 'tico-rename-sound-integration-' + process.pid + '.json');
process.env.TICO_SOUND_STICKER_CACHE_FILE = cacheFile;

const ffmpeg = require('ffmpeg-static');
const pino = require('pino');
const {
  generateWAMessage,
  proto,
  getContentType,
} = require('@whiskeysockets/baileys');
const {
  installTicoStickerMetadata,
  STICKER_PACK_NAME,
} = require('../../src/services/tico-media/sticker-metadata');
const {
  handleRenameSticker,
  handleRoubarFig,
} = require('../../src/handlers/midia/renomearfig');
const WebP = require('node-webpmux');
const {
  clearSoundStickerCache,
} = require('../../src/services/tico-media/sound-sticker-cache');
const {
  envolverSocketTico,
} = require('../../src/services/tico-messages/socket');

function makeSourceMedia(directory) {
  const audioPath = path.join(directory, 'source.ogg');
  const stickerPath = path.join(directory, 'source.webp');

  execFileSync(ffmpeg, [
    '-y',
    '-f', 'lavfi',
    '-i', 'sine=frequency=440:duration=3',
    '-vn',
    '-map', '0:a:0',
    '-ac', '1',
    '-ar', '48000',
    '-c:a', 'libopus',
    '-b:a', '64k',
    '-application', 'voip',
    '-f', 'ogg',
    audioPath,
  ], { stdio: 'ignore' });

  execFileSync(ffmpeg, [
    '-y',
    '-f', 'lavfi',
    '-i', 'testsrc=size=128x128:rate=4:duration=2',
    '-an',
    '-vcodec', 'libwebp_anim',
    '-lossless', '1',
    '-loop', '0',
    stickerPath,
  ], { stdio: 'ignore' });

  return {
    audio: fs.readFileSync(audioPath),
    sticker: fs.readFileSync(stickerPath),
  };
}

test('!rename percorre o socket Tico e entrega ao Baileys envelope sonoro serializável', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-rename-sound-'));
  clearSoundStickerCache({ removePersisted: true });

  try {
    const source = makeSourceMedia(directory);
    const uploads = [];
    const outgoingMessages = [];
    const outgoingPayloads = [];
    const logger = pino({ level: 'silent' });

    const baseSocket = {
      user: { id: '5511888888888@s.whatsapp.net' },
      async sendMessage(jid, payload) {
        outgoingPayloads.push(payload);
        const generated = await generateWAMessage(jid, payload, {
          userJid: this.user.id,
          logger,
          mediaUploadTimeoutMs: 15000,
          upload: async (filePath, options) => {
            const encrypted = fs.readFileSync(filePath);
            uploads.push({ bytes: encrypted.length, mediaType: options.mediaType });
            return {
              mediaUrl: 'https://mmg.whatsapp.net/tico-rename-test-' + uploads.length,
              directPath: '/v/tico-rename-test-' + uploads.length,
            };
          },
        });
        outgoingMessages.push(generated);
        return generated;
      },
    };

    installTicoStickerMetadata(baseSocket);
    const socket = envolverSocketTico(baseSocket);

    const msg = {
      key: {
        remoteJid: 'rename-sound-integration@g.us',
        participant: '5511999999999@s.whatsapp.net',
        id: 'rename-command',
      },
      message: {},
    };
    const content = {
      extendedTextMessage: {
        text: '!rename nome novo',
        contextInfo: {
          stanzaId: 'original-sound-sticker',
          participant: '5511999999999@s.whatsapp.net',
          quotedMessage: {
            stickerMessage: {
              mimetype: 'image/webp',
              isAnimated: true,
              audioMessage: {
                mimetype: 'audio/ogg; codecs=opus',
                seconds: 3,
                ptt: false,
                fileLength: source.audio.length,
                mediaKey: Buffer.alloc(32, 7),
                directPath: '/original/sound-sticker',
                url: 'https://mmg.whatsapp.net/original/sound-sticker',
              },
            },
          },
        },
      },
    };

    const downloaded = [];
    const result = await handleRenameSticker(
      socket,
      msg,
      content,
      msg.key.remoteJid,
      '!rename nome novo',
      'Tester',
      new Map(),
      {
        async downloadMediaMessage(quotedMessage, mode) {
          assert.equal(mode, 'buffer');
          if (quotedMessage.message.stickerMessage) {
            downloaded.push('sticker');
            return source.sticker;
          }
          if (quotedMessage.message.audioMessage) {
            downloaded.push('audio');
            return source.audio;
          }
          throw new Error('Tipo de mídia inesperado no teste de integração.');
        },
      },
    );

    assert.equal(result, true);
    assert.deepEqual(downloaded, ['sticker', 'audio']);
    assert.equal(outgoingMessages.length, 2, 'figurinha e reação devem ser geradas');
    assert.equal(uploads.length, 2, 'WebP e áudio devem ser enviados em uploads separados');
    assert.equal(uploads[0].mediaType, 'sticker');
    assert.equal(uploads[1].mediaType, 'audio');

    const sentMessage = outgoingMessages[0];
    assert.equal(getContentType(sentMessage.message), 'audioStickerMessage');

    const wrappedSticker = sentMessage.message.audioStickerMessage.message.stickerMessage;
    assert.equal(wrappedSticker.isAnimated, true);
    assert.ok(wrappedSticker.audioMessage);
    assert.equal(wrappedSticker.audioMessage.mimetype, 'audio/ogg; codecs=opus');
    assert.ok(wrappedSticker.audioMessage.streamingSidecar?.length > 0);

    const encoded = proto.Message.encode(sentMessage.message).finish();
    const decoded = proto.Message.decode(encoded);
    const decodedAudio = decoded.audioStickerMessage?.message?.stickerMessage?.audioMessage;
    assert.ok(decodedAudio, 'o AudioMessage deve sobreviver à serialização protobuf final');
    assert.ok(decodedAudio.streamingSidecar?.length > 0);

    const exifPayload = outgoingPayloads[0].sticker;
    assert.equal(exifPayload.toString('ascii', 0, 4), 'RIFF');
    assert.equal(exifPayload.toString('ascii', 8, 12), 'WEBP');
    assert.ok(exifPayload.includes(Buffer.from('EXIF')), 'o WebP com metadados Tico deve ser preservado');
  } finally {
    clearSoundStickerCache({ removePersisted: true });
    fs.rmSync(directory, { recursive: true, force: true });
    try { fs.rmSync(cacheFile, { force: true }); } catch { /* ignore */ }
    delete process.env.TICO_SOUND_STICKER_CACHE_FILE;
  }
});


test('/roubarfig also preserves sound through the Baileys send pipeline', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-other-sound-commands-'));
  clearSoundStickerCache({ removePersisted: true });

  try {
    const source = makeSourceMedia(directory);
    const commands = [
      {
        name: '/roubarfig',
        handler: handleRoubarFig,
        caption: '/roubarfig',
        expectedPublisher: /Feito por: Tester/,
      },
    ];

    for (const command of commands) {
      clearSoundStickerCache({ removePersisted: true });
      const uploads = [];
      const outgoingMessages = [];
      const outgoingPayloads = [];
      const logger = pino({ level: 'silent' });

      const baseSocket = {
        user: { id: '5511888888888@s.whatsapp.net' },
        async sendMessage(jid, payload) {
          outgoingPayloads.push(payload);
          const generated = await generateWAMessage(jid, payload, {
            userJid: this.user.id,
            logger,
            mediaUploadTimeoutMs: 15000,
            upload: async (filePath, options) => {
              const encrypted = fs.readFileSync(filePath);
              uploads.push({ bytes: encrypted.length, mediaType: options.mediaType });
              return {
                mediaUrl: 'https://mmg.whatsapp.net/tico-other-command-' + uploads.length,
                directPath: '/v/tico-other-command-' + uploads.length,
              };
            },
          });
          outgoingMessages.push(generated);
          return generated;
        },
      };

      installTicoStickerMetadata(baseSocket);
      const socket = envolverSocketTico(baseSocket);
      const jid = 'rename-sound-' + command.name.slice(1) + '@g.us';
      const msg = {
        key: {
          remoteJid: jid,
          participant: '5511999999999@s.whatsapp.net',
          id: 'command-' + command.name,
        },
        message: {},
      };
      const content = {
        extendedTextMessage: {
          text: command.caption,
          contextInfo: {
            stanzaId: 'original-' + command.name,
            participant: '5511999999999@s.whatsapp.net',
            quotedMessage: {
              stickerMessage: {
                mimetype: 'image/webp',
                isAnimated: true,
                audioMessage: {
                  mimetype: 'audio/ogg; codecs=opus',
                  seconds: 3,
                  ptt: false,
                  fileLength: source.audio.length,
                  mediaKey: Buffer.alloc(32, 9),
                  directPath: '/original/' + command.name,
                  url: 'https://mmg.whatsapp.net/original/' + command.name,
                },
              },
            },
          },
        },
      };

      const downloaded = [];
      const result = await command.handler(
        socket,
        msg,
        content,
        jid,
        command.caption,
        'Tester',
        new Map(),
        {
          async downloadMediaMessage(quotedMessage, mode) {
            assert.equal(mode, 'buffer');
            if (quotedMessage.message.stickerMessage) {
              downloaded.push('sticker');
              return source.sticker;
            }
            if (quotedMessage.message.audioMessage) {
              downloaded.push('audio');
              return source.audio;
            }
            throw new Error('Tipo de m?dia inesperado em ' + command.name);
          },
        },
      );

      assert.equal(result, true, command.name + ' deve concluir');
      assert.deepEqual(downloaded, ['sticker', 'audio'], command.name + ' deve recuperar as duas m?dias');
      assert.equal(outgoingMessages.length, 2, command.name + ' deve enviar figurinha e rea??o');
      assert.equal(uploads.length, 2, command.name + ' deve enviar WebP e ?udio separadamente');
      assert.equal(getContentType(outgoingMessages[0].message), 'audioStickerMessage');

      const stickerMessage = outgoingMessages[0].message.audioStickerMessage.message.stickerMessage;
      const audioMessage = stickerMessage.audioMessage;
      assert.equal(stickerMessage.isAnimated, true);
      assert.equal(audioMessage.mimetype, 'audio/ogg; codecs=opus');
      assert.ok(audioMessage.streamingSidecar?.length > 0);

      const roundTrip = proto.Message.decode(proto.Message.encode(outgoingMessages[0].message).finish());
      const roundTripAudio = roundTrip.audioStickerMessage?.message?.stickerMessage?.audioMessage;
      assert.ok(roundTripAudio?.streamingSidecar?.length > 0, command.name + ' deve sobreviver ao protobuf');

      const image = new WebP.Image();
      await image.load(outgoingPayloads[0].sticker);
      const exifLength = image.exif.readUIntLE(14, 4);
      const metadata = JSON.parse(image.exif.subarray(22, 22 + exifLength).toString('utf8'));
      assert.equal(metadata['sticker-pack-name'], STICKER_PACK_NAME);
      assert.match(metadata['sticker-pack-publisher'], command.expectedPublisher);
    }
  } finally {
    clearSoundStickerCache({ removePersisted: true });
    fs.rmSync(directory, { recursive: true, force: true });
    try { fs.rmSync(cacheFile, { force: true }); } catch { /* ignore */ }
    delete process.env.TICO_SOUND_STICKER_CACHE_FILE;
  }
});
