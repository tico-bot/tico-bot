'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const sharp = require('sharp');

const baileys = require('@whiskeysockets/baileys');
const { generateWAMessageContent, getContentType } = baileys;

test('Baileys monta audioStickerMessage com streamingSidecar validado após os uploads', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sound-sidecar-'));
  const audioPath = path.join(dir, 'sound.ogg');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=2',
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

    const sound = fs.readFileSync(audioPath);
    const sticker = await sharp({
      create: {
        width: 512,
        height: 512,
        channels: 4,
        background: { r: 120, g: 70, b: 190, alpha: 1 },
      },
    }).webp().toBuffer();

    const uploaded = [];
    const content = await generateWAMessageContent({
      sticker,
      isAnimated: true,
      width: 512,
      height: 512,
      sound,
    }, {
      jid: 'sound-sidecar-test@g.us',
      mediaUploadTimeoutMs: 15_000,
      logger: { debug() {}, info() {}, warn() {} },
      upload: async (filePath, options) => {
        const uploadedBytes = fs.readFileSync(filePath);
        uploaded.push({ size: uploadedBytes.length, options });
        return {
          mediaUrl: 'https://mmg.whatsapp.net/v/t62.7119-24/sound-test-' + uploaded.length,
          directPath: '/v/t62.7119-24/sound-test-' + uploaded.length,
        };
      },
    });

    assert.equal(uploaded.length, 2, 'sticker image and sound must both be uploaded');
    assert.equal(getContentType(content), 'audioStickerMessage');

    const stickerMessage = content.audioStickerMessage.message.stickerMessage;
    const audioMessage = stickerMessage.audioMessage;

    assert.ok(stickerMessage, 'the FutureProof wrapper must contain the sticker');
    assert.equal(stickerMessage.isAnimated, true);
    assert.ok(audioMessage?.mediaKey, 'audio upload must provide a media key');
    assert.ok(audioMessage?.fileEncSha256, 'audio upload must provide the encrypted-file hash');
    assert.equal(audioMessage.mimetype, 'audio/ogg; codecs=opus');
    assert.ok(Buffer.isBuffer(audioMessage.streamingSidecar));
    assert.ok(audioMessage.streamingSidecar.length > 0);
    assert.equal(audioMessage.streamingSidecar.length, Math.ceil(uploaded[1].size / 65536) * 10);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
