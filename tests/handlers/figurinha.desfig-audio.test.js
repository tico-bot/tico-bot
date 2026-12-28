'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { muxStickerAudioIntoVideo } = require('../../src/handlers/figurinha');

test('!desfig consegue muxar o áudio de uma figurinha sonora no MP4', async () => {
  const ffmpeg = require('ffmpeg-static');
  const ffprobe = require('ffprobe-static').path;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-desfig-audio-test-'));
  const videoPath = path.join(dir, 'video.mp4');
  const audioPath = path.join(dir, 'audio.ogg');

  try {
    execFileSync(ffmpeg, [
      '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=256x256:r=8:d=1',
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoPath,
    ], { stdio: 'ignore' });
    execFileSync(ffmpeg, [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:a', 'libopus', '-f', 'ogg', audioPath,
    ], { stdio: 'ignore' });

    const result = await muxStickerAudioIntoVideo(
      fs.readFileSync(videoPath),
      fs.readFileSync(audioPath),
      'audio/ogg; codecs=opus'
    );

    const outputPath = path.join(dir, 'result.mp4');
    fs.writeFileSync(outputPath, result);
    const streams = JSON.parse(execFileSync(ffprobe, [
      '-v', 'error', '-show_entries', 'stream=codec_type',
      '-of', 'json', outputPath,
    ], { encoding: 'utf8' })).streams;

    assert.ok(streams.some(stream => stream.codec_type === 'video'));
    assert.ok(streams.some(stream => stream.codec_type === 'audio'));
    assert.equal(result.toString('ascii', 4, 8), 'ftyp');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('!desfig envia separadamente o áudio incorporado a uma figurinha de imagem', async () => {
  const Module = require('node:module');
  const sharp = require('sharp');
  const jid = 'grupo@s.whatsapp.net';
  const stickerBuffer = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 30, g: 120, b: 220 } },
  }).webp().toBuffer();
  const audioBuffer = Buffer.alloc(512, 7);
  const audioMessage = {
    mimetype: 'audio/ogg; codecs=opus',
    seconds: 2,
    ptt: true,
  };
  const originalLoad = Module._load;
  const modulePath = require.resolve('../../src/handlers/midia/figurinha');
  const previousModule = require.cache[modulePath];
  const sent = [];

  Module._load = function (request, parent, isMain) {
    if (request === '@whiskeysockets/baileys') {
      const baileys = originalLoad.call(this, request, parent, isMain);
      return {
        ...baileys,
        downloadMediaMessage: async source => {
          if (source.message?.stickerMessage) return stickerBuffer;
          if (source.message?.audioMessage) return audioBuffer;
          throw new Error('Mensagem de mídia inesperada no teste.');
        },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  let handler;
  delete require.cache[modulePath];
  try {
    handler = require('../../src/handlers/midia/figurinha');
  } finally {
    Module._load = originalLoad;
    delete require.cache[modulePath];
    if (previousModule) require.cache[modulePath] = previousModule;
  }

  const msg = {
    key: { remoteJid: jid, id: 'desfig-command', participant: 'user@s.whatsapp.net' },
    message: { extendedTextMessage: { text: '!desfig' } },
  };
  const content = {
    extendedTextMessage: {
      contextInfo: {
        stanzaId: 'quoted-sticker',
        participant: 'user@s.whatsapp.net',
        quotedMessage: {
          stickerMessage: { mimetype: 'image/webp', audioMessage },
        },
      },
    },
  };
  const sock = {
    updateMediaMessage: async () => {},
    sendMessage: async (_jid, payload, options) => {
      sent.push({ payload, options });
    },
  };

  await handler.handleDesfig(sock, msg, content, jid);

  const imageIndex = sent.findIndex(item => item.payload.image);
  const audioIndex = sent.findIndex(item => item.payload.audio);
  assert.ok(imageIndex >= 0, 'deve enviar a imagem convertida');
  assert.ok(audioIndex > imageIndex, 'deve enviar o áudio em uma mensagem separada após a imagem');
  assert.deepEqual(sent[audioIndex].payload.audio, audioBuffer);
  assert.equal(sent[audioIndex].payload.mimetype, audioMessage.mimetype);
  assert.equal(sent[audioIndex].payload.ptt, true);
  assert.equal(sent[audioIndex].payload.seconds, 2);
});
