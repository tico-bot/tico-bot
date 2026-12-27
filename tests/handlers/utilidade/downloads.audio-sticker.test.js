'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const cacheFile = path.join(os.tmpdir(), 'tico-audio-sticker-cache-' + process.pid + '.json');
process.env.TICO_SOUND_STICKER_CACHE_FILE = cacheFile;

const baileysPath = require.resolve('@whiskeysockets/baileys');
const originalBaileysExports = require(baileysPath);
let mediaBuffer = null;
let downloadedMessage = null;

require.cache[baileysPath].exports = {
  ...originalBaileysExports,
  downloadMediaMessage: async message => {
    downloadedMessage = message;
    return mediaBuffer;
  },
};

const {
  handleAudioDownload,
  _getQuotedStickerContext,
} = require('../../../src/handlers/utilidade/downloads');
const { envolverSocketTico } = require('../../../src/services/tico-messages/socket');
const {
  cacheSoundStickerMessage,
  clearSoundStickerCache,
} = require('../../../src/services/tico-media/sound-sticker-cache');

const jid = 'audio-sticker-test@s.whatsapp.net';
const stickerAudioMessage = {
  url: 'https://mmg.whatsapp.net/example.enc',
  mimetype: 'audio/ogg; codecs=opus',
  seconds: 2,
  mediaKey: Buffer.from('test-media-key'),
};

function makeAudioCommandWithQuotedContent(quotedContent, command = '/audio') {
  return {
    key: { remoteJid: jid, id: 'audio-command-1' },
    message: {
      extendedTextMessage: {
        text: command,
        contextInfo: {
          stanzaId: 'quoted-sound-sticker-1',
          fromMe: true,
          quotedMessage: {
            ephemeralMessage: {
              message: quotedContent,
            },
          },
        },
      },
    },
  };
}

function makeAudioCommand(stickerMessage, command = '/audio') {
  return makeAudioCommandWithQuotedContent({ stickerMessage }, command);
}

test('identifica o áudio dentro do envelope audioStickerMessage do Baileys', () => {
  clearSoundStickerCache({ removePersisted: true });
  const msg = makeAudioCommandWithQuotedContent({
    audioStickerMessage: {
      message: {
        stickerMessage: { audioMessage: stickerAudioMessage },
      },
    },
  });
  const context = _getQuotedStickerContext(msg, jid);

  assert.ok(context);
  assert.equal(context.key.remoteJid, jid);
  assert.equal(context.key.id, 'quoted-sound-sticker-1');
  assert.equal(context.key.fromMe, true);
  assert.equal(context.audioMessage, stickerAudioMessage);
  assert.ok(context.message.stickerMessage);
});

test('/audio extrai o áudio de uma figurinha sonora citada e envia MP3', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-audio-sticker-test-'));
  const audioPath = path.join(dir, 'source.ogg');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=2',
      '-c:a', 'libopus',
      '-b:a', '64k',
      '-f', 'ogg',
      audioPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(audioPath);
    downloadedMessage = null;
    clearSoundStickerCache({ removePersisted: true });
    const cachedAudioMessage = {
      ...stickerAudioMessage,
      mediaKey: Buffer.alloc(32, 8),
      directPath: '/quoted/sound-sticker-audio',
    };
    assert.equal(cacheSoundStickerMessage({
      key: { remoteJid: jid, id: 'quoted-sound-sticker-1', fromMe: true },
      message: {
        audioStickerMessage: {
          message: {
            stickerMessage: { isAnimated: true, audioMessage: cachedAudioMessage },
          },
        },
      },
    }), true);

    const sent = [];
    const sock = envolverSocketTico({
      sendMessage: async (_jid, payload, options) => {
        sent.push({ payload, options });
        return {};
      },
    });
    // O WhatsApp omite audioMessage na cópia citada; o cache deve restaurá-lo.
    const msg = makeAudioCommand({ isAnimated: true, mimetype: 'image/webp' });

    await handleAudioDownload(sock, msg, jid, '/audio');

    assert.ok(downloadedMessage, 'should download the cached embedded audio rather than the sticker image');
    assert.equal(downloadedMessage.key.id, 'quoted-sound-sticker-1');
    assert.equal(downloadedMessage.key.fromMe, true);
    assert.deepEqual(downloadedMessage.message.audioMessage, cachedAudioMessage);

    const audioSend = sent.find(item => Buffer.isBuffer(item.payload?.audio));
    assert.ok(audioSend, 'should send the extracted audio');
    assert.equal(audioSend.payload.mimetype, 'audio/mpeg');
    assert.equal(audioSend.payload.ptt, false);
    assert.ok(audioSend.payload.audio.length > 1000);

    const infoMessage = sent.find(item =>
      typeof item.payload?.text === 'string' && item.payload.text.includes('ÁUDIO EXTRAÍDO'));
    assert.ok(infoMessage, 'should send a formatted extraction summary');
    assert.match(infoMessage.payload.text, /^┋✦ 🎧 \*ÁUDIO EXTRAÍDO\*/u);
    assert.doesNotMatch(infoMessage.payload.text, /^┏━/u, 'should use the global Tico formatter instead of a custom header');

    const completion = sent.find(item =>
      item.payload?.react?.text === '✅');
    assert.ok(completion, 'should react with success after extraction');
  } finally {
    mediaBuffer = null;
    downloadedMessage = null;
    clearSoundStickerCache({ removePersisted: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/audio informa quando a figurinha citada não tem áudio incorporado', async () => {
  clearSoundStickerCache({ removePersisted: true });
  downloadedMessage = null;
  const sent = [];
  const sock = envolverSocketTico({
    sendMessage: async (_jid, payload) => {
      sent.push(payload);
      return {};
    },
  });
  const msg = makeAudioCommand({ isAnimated: true, mimetype: 'image/webp' }, '!audio');

  await handleAudioDownload(sock, msg, jid, '!audio');

  assert.equal(downloadedMessage, null, 'should not try to download absent embedded audio');
  const warning = sent.find(payload =>
    typeof payload?.text === 'string' && /figurinha não tem áudio/i.test(payload.text));
  assert.ok(warning, 'should explain that the sticker has no recoverable audio');
  assert.ok(warning.text.includes('!audio'));
  assert.match(warning.text, /^┋! ⚠️/u, 'should use the global Tico feedback format');
  assert.ok(warning.text.includes('ESTA FIGURINHA NÃO TEM ÁUDIO'));
  assert.doesNotMatch(warning.text, /^┏━/u, 'should not use the custom compact header');
});

test.after(() => {
  clearSoundStickerCache({ removePersisted: true });
  fs.rmSync(cacheFile, { force: true });
  delete process.env.TICO_SOUND_STICKER_CACHE_FILE;
  require.cache[baileysPath].exports = originalBaileysExports;
});
