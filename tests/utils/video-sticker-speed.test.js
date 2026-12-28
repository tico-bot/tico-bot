'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  VIDEO_INPUT_MAX_SECONDS,
  VIDEO_STICKER_MAX_SECONDS,
  getVideoPlaybackSpeed,
} = require('../../src/utils/video-sticker-speed');

test('vídeos de até 10 segundos não são acelerados', () => {
  assert.equal(getVideoPlaybackSpeed(0), 1);
  assert.equal(getVideoPlaybackSpeed(8.9), 1);
  assert.equal(getVideoPlaybackSpeed(9), 1);
});

test('vídeos acima de 10 e até 20 segundos mantêm a aceleração proporcional', () => {
  assert.equal(getVideoPlaybackSpeed(12), 12 / VIDEO_STICKER_MAX_SECONDS);
  assert.equal(getVideoPlaybackSpeed(20), 20 / VIDEO_STICKER_MAX_SECONDS);
});

test('vídeos acima de 20 segundos passam para 3x e depois 4x', () => {
  assert.equal(getVideoPlaybackSpeed(20.1), 3);
  assert.equal(getVideoPlaybackSpeed(30), 3);
  assert.equal(getVideoPlaybackSpeed(30.1), 4);
  assert.equal(getVideoPlaybackSpeed(35), 4);
});

test('as faixas de aceleração mantêm o vídeo final em até 10 segundos', () => {
  const samples = [9.1, 12, 20, 20.1, 24, 27, 27.1, 30, 35];
  for (const duration of samples) {
    const outputDuration = duration / getVideoPlaybackSpeed(duration);
    assert.ok(
      outputDuration <= VIDEO_STICKER_MAX_SECONDS + 1e-9,
      `vídeo de ${duration}s resultaria em ${outputDuration}s`,
    );
  }
});

test('o novo limite de entrada é de 35 segundos', () => {
  assert.equal(VIDEO_INPUT_MAX_SECONDS, 35);
});
