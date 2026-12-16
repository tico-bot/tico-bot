'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const media = require('../../../src/services/tico-media/index');

test('Tico Media expõe pipelines especializados e mantém as APIs antigas', () => {
  assert.strictEqual(media.stickers, require('../../../src/sticker'));
  assert.strictEqual(media.videoPolicy, require('../../../src/utils/video-sticker-speed'));
  assert.strictEqual(media.backgroundRemoval, require('../../../src/utils/background-removal'));
  assert.strictEqual(media.audioMetadata, require('../../../src/utils/mp3-metadata'));
  assert.strictEqual(media.stickerMetadata, require('../../../src/utils/sticker-metadata'));
  assert.strictEqual(media.library, require('../../../src/handlers/utilidade/media-library'));
  assert.strictEqual(media.localCache, require('../../../src/handlers/utilidade/media-cache-local'));
});
