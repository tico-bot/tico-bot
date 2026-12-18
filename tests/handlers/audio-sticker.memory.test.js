'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.TICO_SOUND_STICKER_CACHE_FILE = path.join(
  os.tmpdir(),
  'tico-sound-sticker-memory-test-' + process.pid + '.json',
);

const { sendSoundSticker } = require('../../src/handlers/audio-sticker');
const {
  getCachedSoundSticker,
  clearSoundStickerCache,
} = require('../../src/services/tico-media/sound-sticker-cache');

test.after(() => {
  clearSoundStickerCache({ removePersisted: true });
  try { fs.rmSync(process.env.TICO_SOUND_STICKER_CACHE_FILE, { force: true }); } catch { /* ignore */ }
  delete process.env.TICO_SOUND_STICKER_CACHE_FILE;
});

test('memoriza a referência do áudio de uma figurinha criada pelo próprio Tico', async () => {
  clearSoundStickerCache({ removePersisted: true });
  const jid = 'own-sound-sticker@g.us';
  const audioMessage = {
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 3,
    mediaKey: Buffer.alloc(32, 7),
    directPath: '/own-sound-sticker/audio',
  };
  const sent = [];
  const sock = {
    async sendMessage(target, payload) {
      sent.push({ target, payload });
      if (payload?.sticker && payload?.sound) {
        return {
          key: { remoteJid: target, id: 'created-by-tico-1', fromMe: true },
          message: {
            audioStickerMessage: {
              message: {
                stickerMessage: { mimetype: 'image/webp', audioMessage },
              },
            },
          },
        };
      }
      return {};
    },
  };
  const command = { key: { remoteJid: jid, id: 'command-1' } };

  await sendSoundSticker(
    sock,
    command,
    jid,
    Buffer.from('webp-sticker'),
    {
      buffer: Buffer.from('ogg-opus-sound'),
      seconds: 3,
      mimetype: 'audio/ogg; codecs=opus',
    },
    null,
    new Map(),
    'Pessoa Teste',
  );

  const cached = getCachedSoundSticker(jid, 'created-by-tico-1');
  assert.ok(cached, 'the sound sticker sent by Tico should be indexed');
  assert.equal(cached.key.fromMe, true);
  assert.deepEqual(cached.audioMessage.mediaKey, audioMessage.mediaKey);
  assert.equal(cached.audioMessage.directPath, audioMessage.directPath);
  assert.equal(sent[0].payload.isAnimated, true);
  assert.equal(sent[0].payload.width, 512);
  assert.equal(sent[0].payload.height, 512);
});
