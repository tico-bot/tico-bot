'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const WebP = require('node-webpmux');
const StickerPack = require('../../../src/models/StickerPack');
const { handleFigEnviar } = require('../../../src/handlers/extras/figpack');
const {
  STICKER_PACK_NAME,
  STICKER_PACK_PHONE,
  installTicoStickerMetadata,
} = require('../../../src/utils/sticker-metadata');

async function readStickerMetadata(buffer) {
  const image = new WebP.Image();
  await image.load(buffer);
  assert.ok(Buffer.isBuffer(image.exif), 'A figurinha enviada deve conter EXIF.');
  const length = image.exif.readUIntLE(14, 4);
  return JSON.parse(image.exif.subarray(22, 22 + length).toString('utf8'));
}

test('figenviar inclui o nome e o telefone do Tico na linha do pacote', async () => {
  const source = await sharp({
    create: {
      width: 96,
      height: 96,
      channels: 3,
      background: '#5577aa',
    },
  }).webp().toBuffer();

  const originalFindOne = StickerPack.findOne;
  StickerPack.findOne = () => ({
    lean: async () => ({ webp: source }),
  });

  const sock = {
    sent: [],
    async sendMessage(...args) {
      this.sent.push(args);
      return true;
    },
  };
  installTicoStickerMetadata(sock);

  try {
    const jid = 'figpack-test@g.us';
    await handleFigEnviar(
      sock,
      { key: { id: 'command-figenviar' } },
      jid,
      'teste',
      '!',
    );

    assert.equal(sock.sent.length, 1);
    const [sentJid, payload] = sock.sent[0];
    assert.equal(sentJid, jid);

    const metadata = await readStickerMetadata(payload.sticker);
    assert.equal(metadata['sticker-pack-name'], STICKER_PACK_NAME);
    assert.ok(metadata['sticker-pack-name'].includes('Tico Bot'));
    assert.ok(metadata['sticker-pack-name'].includes(STICKER_PACK_PHONE));
  } finally {
    StickerPack.findOne = originalFindOne;
  }
});
