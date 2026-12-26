'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const cacheFile = path.join(os.tmpdir(), 'tico-sound-sticker-service-' + process.pid + '.json');
process.env.TICO_SOUND_STICKER_CACHE_FILE = cacheFile;

const {
  buildQuotedMessage,
  detectSoundAudioFormat,
  getCachedSoundStickerForQuote,
  sendStickerWithSound,
} = require('../../src/services/tico-media/sound-sticker');
const {
  cacheSoundStickerMessage,
  clearSoundStickerCache,
} = require('../../src/services/tico-media/sound-sticker-cache');

function makeOggOpusBuffer(size = 256) {
  const buffer = Buffer.alloc(size, 1);
  buffer.write('OggS', 0, 'ascii');
  buffer.write('OpusHead', 28, 'ascii');
  return buffer;
}

test('monta a chave original da mensagem citada com participante e fromMe', () => {
  const quoted = { audioMessage: { seconds: 2 } };
  const message = buildQuotedMessage('fallback@g.us', {
    remoteJid: 'original@g.us',
    stanzaId: 'original-message',
    participant: '5511999999999@s.whatsapp.net',
    fromMe: true,
  }, quoted);

  assert.equal(message.key.remoteJid, 'original@g.us');
  assert.equal(message.key.id, 'original-message');
  assert.equal(message.key.participant, '5511999999999@s.whatsapp.net');
  assert.equal(message.key.fromMe, true);
  assert.equal(message.message, quoted);
});

test('detects Ogg/Opus and MP4 formats and rejects unknown audio', () => {
  const ogg = makeOggOpusBuffer();
  const mp4 = Buffer.alloc(128);
  mp4.write('ftyp', 4, 'ascii');

  assert.equal(detectSoundAudioFormat(ogg), 'audio/ogg; codecs=opus');
  assert.equal(detectSoundAudioFormat(mp4), 'audio/mp4');
  assert.equal(detectSoundAudioFormat(Buffer.alloc(128, 7)), null);
  assert.equal(detectSoundAudioFormat(null), null);
});

test('finds the original sticker reference even with PN/LID aliases', () => {
  clearSoundStickerCache({ removePersisted: true });

  const message = {
    key: {
      remoteJid: '120363000000000000@g.us',
      id: 'sound-sticker-original',
      fromMe: true,
    },
    message: {
      audioStickerMessage: {
        message: {
          stickerMessage: {
            audioMessage: {
              mediaKey: Buffer.alloc(32, 4),
              directPath: '/original/sound-sticker',
              seconds: 3,
            },
          },
        },
      },
    },
  };

  assert.equal(cacheSoundStickerMessage(message), true);

  const cached = getCachedSoundStickerForQuote('group-alias@g.us', {
    stanzaId: 'sound-sticker-original',
  });

  assert.equal(cached.key.remoteJid, message.key.remoteJid);
  assert.equal(cached.audioMessage.seconds, 3);
});

test('envia figurinha comum sem tentar inventar uma faixa sonora', async () => {
  clearSoundStickerCache({ removePersisted: true });

  const payload = { sticker: Buffer.from('webp-placeholder') };
  const sent = [];
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    const result = await sendStickerWithSound({
      sock: {
        async sendMessage(jid, content) {
          sent.push({ jid, content });
          return { key: { id: 'plain-sticker' }, message: {} };
        },
      },
      jid: 'plain-sticker@g.us',
      contextInfo: {},
      quotedContent: { stickerMessage: {} },
      stickerPayload: payload,
    });

    assert.equal(result.hasSound, false);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].content, payload);
  } finally {
    console.warn = originalWarn;
  }
});

test('rejects invalid audio before sending the sticker', async () => {
  clearSoundStickerCache({ removePersisted: true });

  let sendCount = 0;
  await assert.rejects(
    sendStickerWithSound({
      sock: {
        async sendMessage() {
          sendCount += 1;
          return { message: {} };
        },
      },
      jid: 'invalid-sound@g.us',
      contextInfo: {
        stanzaId: 'quoted-invalid',
        participant: '5511999999999@s.whatsapp.net',
      },
      quotedContent: {
        stickerMessage: {
          audioMessage: { seconds: 2 },
        },
      },
      stickerPayload: { sticker: Buffer.from('webp-placeholder') },
      downloader: async () => Buffer.alloc(256, 9),
      cachedSoundSticker: null,
    }),
    /WhatsApp-supported Ogg\/Opus or MP4\/M4A/
  );

  assert.equal(sendCount, 0);
});

test('attaches audio, verifies the envelope and caches the new message reference', async () => {
  clearSoundStickerCache({ removePersisted: true });

  const audio = makeOggOpusBuffer(512);
  const payload = { sticker: Buffer.from('webp-placeholder') };
  const sidecar = Buffer.alloc(10, 3);
  let sentPayload = null;
  let downloadKey = null;

  const sentSticker = {
    key: {
      remoteJid: 'sound-result@g.us',
      id: 'new-sound-sticker',
      fromMe: true,
    },
    message: {
      audioStickerMessage: {
        message: {
          stickerMessage: {
            audioMessage: {
              mimetype: 'audio/ogg; codecs=opus',
              seconds: 3,
              mediaKey: Buffer.alloc(32, 5),
              directPath: '/sent/sound-sticker',
              streamingSidecar: sidecar,
            },
          },
        },
      },
    },
  };

  const result = await sendStickerWithSound({
    sock: {
      async sendMessage(jid, content) {
        sentPayload = content;
        return sentSticker;
      },
    },
    jid: 'sound-result@g.us',
    contextInfo: {
      stanzaId: 'quoted-sound',
      participant: '5511999999999@s.whatsapp.net',
    },
    quotedContent: {
      stickerMessage: {
        audioMessage: { seconds: 3 },
      },
    },
    stickerPayload: payload,
    downloader: async (quotedMessage) => {
      downloadKey = quotedMessage.key;
      return audio;
    },
    cachedSoundSticker: null,
    commandLabel: '/test',
  });

  assert.equal(result.hasSound, true);
  assert.equal(result.source, 'quoted message');
  assert.equal(sentPayload.sound, audio);
  assert.equal(sentPayload.isAnimated, true);
  assert.equal(sentPayload.width, 512);
  assert.equal(sentPayload.height, 512);
  assert.equal(downloadKey.id, 'quoted-sound');

  const cached = getCachedSoundStickerForQuote('sound-result@g.us', {
    stanzaId: 'new-sound-sticker',
  });
  assert.equal(cached.audioMessage.directPath, '/sent/sound-sticker');
  assert.equal(cached.audioMessage.streamingSidecar.length, 10);
});

test.after(() => {
  clearSoundStickerCache({ removePersisted: true });
  try { fs.rmSync(cacheFile, { force: true }); } catch { /* ignore */ }
  delete process.env.TICO_SOUND_STICKER_CACHE_FILE;
});


test('não transforma falha de verificação pós-envio numa falha de envio da figurinha sonora', async () => {
  clearSoundStickerCache({ removePersisted: true });

  const sentSticker = {
    key: {
      remoteJid: 'sent-invalid-envelope@g.us',
      id: 'sent-but-unverified',
      fromMe: true,
    },
    message: {
      stickerMessage: {},
    },
  };
  let sendCount = 0;
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    const result = await sendStickerWithSound({
      sock: {
        async sendMessage() {
          sendCount += 1;
          return sentSticker;
        },
      },
      jid: 'sent-invalid-envelope@g.us',
      contextInfo: {
        stanzaId: 'quoted-sound-invalid-envelope',
        participant: '5511999999999@s.whatsapp.net',
      },
      quotedContent: {
        stickerMessage: {
          audioMessage: { seconds: 3 },
        },
      },
      stickerPayload: { sticker: Buffer.from('webp-placeholder') },
      downloader: async () => makeOggOpusBuffer(256),
      cachedSoundSticker: null,
      commandLabel: '/rename',
    });

    assert.equal(sendCount, 1);
    assert.equal(result.sentSticker, sentSticker);
    assert.equal(result.hasSound, true);
    assert.equal(result.envelopeVerified, false);
    assert.equal(getCachedSoundStickerForQuote('sent-invalid-envelope@g.us', {
      stanzaId: 'sent-but-unverified',
    }), null);
  } finally {
    console.warn = originalWarn;
  }
});
