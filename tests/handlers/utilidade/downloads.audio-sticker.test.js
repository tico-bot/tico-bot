'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const stringWidth = require('string-width');
const { execFileSync } = require('node:child_process');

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

const jid = 'audio-sticker-test@s.whatsapp.net';
const stickerAudioMessage = {
  url: 'https://mmg.whatsapp.net/example.enc',
  mimetype: 'audio/ogg; codecs=opus',
  seconds: 2,
  mediaKey: Buffer.from('test-media-key'),
};

function makeAudioCommand(stickerMessage, command = '/audio') {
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
              message: {
                stickerMessage,
              },
            },
          },
        },
      },
    },
  };
}

test('identifica o áudio incorporado em uma figurinha sonora citada', () => {
  const msg = makeAudioCommand({ audioMessage: stickerAudioMessage });
  const context = _getQuotedStickerContext(msg, jid);

  assert.ok(context);
  assert.equal(context.key.remoteJid, jid);
  assert.equal(context.key.id, 'quoted-sound-sticker-1');
  assert.equal(context.key.fromMe, true);
  assert.equal(context.audioMessage, stickerAudioMessage);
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
    const sent = [];
    const sock = {
      sendMessage: async (_jid, payload, options) => {
        sent.push({ payload, options });
        return {};
      },
    };
    const msg = makeAudioCommand({
      isAnimated: true,
      mimetype: 'image/webp',
      audioMessage: stickerAudioMessage,
    });

    await handleAudioDownload(sock, msg, jid, '/audio');

    assert.ok(downloadedMessage, 'should download the embedded audio rather than the sticker image');
    assert.equal(downloadedMessage.key.id, 'quoted-sound-sticker-1');
    assert.deepEqual(downloadedMessage.message.audioMessage, stickerAudioMessage);

    const audioSend = sent.find(item => Buffer.isBuffer(item.payload?.audio));
    assert.ok(audioSend, 'should send the extracted audio');
    assert.equal(audioSend.payload.mimetype, 'audio/mpeg');
    assert.equal(audioSend.payload.ptt, false);
    assert.ok(audioSend.payload.audio.length > 1000);

    const infoMessage = sent.find(item =>
      typeof item.payload?.text === 'string' && item.payload.text.includes('ÁUDIO EXTRAÍDO'));
    assert.ok(infoMessage, 'should send a formatted extraction summary');
    assert.match(infoMessage.payload.text, /^┏━ 🎧 ÁUDIO EXTRAÍDO ━┓/u);
    assert.doesNotMatch(infoMessage.payload.text, /𖦹|⭒/u);
    const infoLines = infoMessage.payload.text.split(/\r?\n/u);
    assert.equal(stringWidth(infoLines[0]), stringWidth(infoLines.at(-1)));

    const completion = sent.find(item =>
      item.payload?.react?.text === '✅');
    assert.ok(completion, 'should react with success after extraction');
  } finally {
    mediaBuffer = null;
    downloadedMessage = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/audio informa quando a figurinha citada não tem áudio incorporado', async () => {
  downloadedMessage = null;
  const sent = [];
  const sock = {
    sendMessage: async (_jid, payload) => {
      sent.push(payload);
      return {};
    },
  };
  const msg = makeAudioCommand({ isAnimated: true, mimetype: 'image/webp' }, '!audio');

  await handleAudioDownload(sock, msg, jid, '!audio');

  assert.equal(downloadedMessage, null, 'should not try to download absent embedded audio');
  assert.ok(sent.some(payload =>
    typeof payload?.text === 'string' && /figurinha não tem áudio/i.test(payload.text)));
  assert.ok(sent.some(payload =>
    typeof payload?.text === 'string' && payload.text.includes('!audio')));
});
