'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const { juntarContinuacoesVisuais } = require('../helpers/texto-formatado');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  getDuration,
  getVideoSoundAccelerationNotice,
  formatarAvisoFigurinhaSonora,
  getVideoOnlyAccelerationNotice,
} = require('../../src/handlers/audio-sticker');

test('/sa avisa antes de acelerar vídeos acima de 10 segundos', () => {
  assert.equal(getVideoSoundAccelerationNotice(10), null);
  assert.equal(getVideoSoundAccelerationNotice(8.8), null);

  const notice = getVideoSoundAccelerationNotice(12);
  assert.match(notice, /Opa! Esse vídeo tem \*12 segundos\*, mas a figurinha sonora comporta até \*10 segundos\*/);
  assert.match(notice, /não vou cortar nenhum pedaço/);
  assert.match(notice, /Vou acelerar o vídeo e o áudio juntos em \*1,2x\*/);
  assert.match(notice, /Prefere manter a velocidade original\? Envie um vídeo de até \*10 segundos\*/i);
});

test('aviso da figurinha sonora usa a moldura compacta aprovada e mantém as linhas alinhadas', () => {
  const aviso = formatarAvisoFigurinhaSonora(getVideoSoundAccelerationNotice(10.7));
  const linhas = aviso.split(/\r?\n/u);
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';

  assert.ok(linhas[0].startsWith('┏┉') && linhas[0].includes(ornamento) && linhas[0].endsWith('┓'));
  assert.equal(linhas[1], '┋✦ 🎧 FIGURINHA SONORA ✦');
  assert.ok(linhas[2].startsWith('┗┉') && linhas[2].includes(ornamento) && linhas[2].endsWith('┛'));
  assert.ok(stringWidth(linhas[0]) > stringWidth(linhas[1]));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  assert.ok(stringWidth(linhas[0]) <= 28, 'the more compact header should fit a narrow mobile display');
  assert.match(aviso, /10,7 segundos/);
  assert.match(juntarContinuacoesVisuais(aviso), /1,07x/);
  assert.match(juntarContinuacoesVisuais(aviso), /não vou cortar nenhum pedaço/);
});

test('/sa mostra aceleração de 3x e 4x nas durações maiores', () => {
  assert.match(getVideoSoundAccelerationNotice(21), /3x/);
  assert.match(getVideoSoundAccelerationNotice(35), /4x/);
  assert.match(getVideoOnlyAccelerationNotice(21), /3x/);
  assert.match(getVideoOnlyAccelerationNotice(35), /4x/);
});

test('/sa e /saudio usam a duração real do arquivo em vez de confiar no valor arredondado do WhatsApp', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sound-duration-'));
  const videoPath = path.join(dir, 'twelve-seconds.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=blue:s=128x128:r=8:d=12',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=12',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-shortest',
      videoPath,
    ], { stdio: 'ignore' });

    const buffer = fs.readFileSync(videoPath);
    const actualDuration = await getDuration(buffer, 'mp4', 5);

    assert.ok(actualDuration > 11.5 && actualDuration <= 12.1, 'should use the probed 12-second duration');
    assert.match(getVideoSoundAccelerationNotice(actualDuration), /Vou acelerar o vídeo e o áudio/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('/saudio limita a animação do vídeo a 9 segundos', () => {
  assert.equal(getVideoOnlyAccelerationNotice(9), null);
  assert.equal(getVideoOnlyAccelerationNotice(8.8), null);

  const notice = getVideoOnlyAccelerationNotice(12);
  assert.match(notice, /limite de \*9 segundos\*/);
});
