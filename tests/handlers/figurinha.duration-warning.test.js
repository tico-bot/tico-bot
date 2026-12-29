'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  videoToStickerBuffer,
  getVideoAccelerationNotice,
  handleMenuFig,
} = require('../../src/handlers/figurinha');

test('só avisa sobre aceleração quando o vídeo ultrapassa 10 segundos', () => {
  assert.equal(getVideoAccelerationNotice(10), null);
  assert.equal(getVideoAccelerationNotice(9.5), null);

  const notice = getVideoAccelerationNotice(12);
  assert.match(notice, /Vou acelerá-lo em \*1\.2x\* para caber no limite/);
  assert.match(notice, /envie um vídeo de até \*10 segundos\*/i);
});

test('usa a duração real do vídeo para avisar mesmo quando o WhatsApp informa duração menor', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-duration-warning-'));
  const videoPath = path.join(dir, 'twelve-seconds.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=blue:s=128x128:r=8:d=12',
      '-an',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      videoPath,
    ], { stdio: 'ignore' });

    let detectedDuration = 0;
    const videoBuffer = fs.readFileSync(videoPath);
    const sticker = await videoToStickerBuffer(
      videoBuffer,
      'mp4',
      8,
      10,
      duration => { detectedDuration = duration; }
    );

    assert.ok(Buffer.isBuffer(sticker) && sticker.length > 100);
    assert.ok(sticker.length <= 1_000_000, 'the primary converter must keep video stickers at or below 1 MB');

    const { convertVideoToSticker } = require('../../src/services/tico-media/stickers');
    const fallbackSticker = await convertVideoToSticker(videoBuffer, 12);
    assert.ok(fallbackSticker.length <= 1_000_000, 'the fallback converter must also keep video stickers at or below 1 MB');
    assert.ok(detectedDuration > 10 && detectedDuration <= 12.1);
    assert.match(getVideoAccelerationNotice(detectedDuration), /Vou acelerá-lo/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('menufig lista os modos de figurinha sonora, incluindo o teste experimental', async () => {
  const sent = [];
  const sock = { sendMessage: async (_jid, payload) => sent.push(payload) };
  const jid = 'sticker-menu-test@g.us';

  await handleMenuFig(sock, { key: { remoteJid: jid } }, jid, () => '!');

  const menu = sent.find(payload => typeof payload?.text === 'string')?.text || '';
  assert.ok(menu.includes('┋⟡ !sa'), 'o menu deve listar o modo padrão');
  assert.ok(menu.includes('┋⟡ !sa15'), 'o menu deve listar o modo de 15 segundos');
  assert.match(menu, /Até 15s, sem acelerar nem cortar/);
  assert.ok(menu.includes('┋⟡ !sa20'), 'o menu deve listar o modo de 20 segundos');
  assert.ok(menu.includes('┋⟡ !sa25'), 'o menu deve listar o modo experimental de 25 segundos');
  assert.ok(menu.includes('┋⟡ !sahd'), 'o menu deve listar o modo HD');
  assert.match(menu, /Padrão: até 10s; acelera vídeo e áudio juntos/);
  assert.match(menu, /Até 20s, sem acelerar nem cortar/);
  assert.ok(!menu.includes('!sa25 (experimental)'), 'o menu deve mostrar apenas o comando experimental, sem explicação');
});
