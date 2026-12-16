'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const sharp = require('sharp');
const WebP = require('node-webpmux');
const {
  STICKER_PACK_NAME,
  STICKER_PACK_PHONE,
  createStickerExif,
  addTicoStickerMetadata,
  createTicoStickerMessage,
  installTicoStickerMetadata,
} = require('../../src/utils/sticker-metadata');
const { envolverSocketTico } = require('../../src/handlers/diversao/tico-ui');
test('exibe o nome e o telefone do Tico na linha branca do pacote', () => {
  assert.equal(STICKER_PACK_NAME, 'Tico Bot · ' + STICKER_PACK_PHONE);
  assert.ok(STICKER_PACK_NAME.includes('Tico Bot · +55 61 98327-0461'));
  assert.equal(STICKER_PACK_NAME.endsWith('·'), false);
  assert.ok(STICKER_PACK_NAME.includes('Tico Bot'));
  assert.ok(STICKER_PACK_NAME.includes('+55 61 98327-0461'));
});


test('coloca o credito do criador numa nova linha abaixo do nome e numero do Tico', () => {
  const exif = createStickerExif({ creatorName: 'Criador do teste' });
  const length = exif.readUIntLE(14, 4);
  const metadata = JSON.parse(exif.subarray(22, 22 + length).toString('utf8'));
  assert.equal(metadata['sticker-pack-publisher'], '\nFeito por: Criador do teste');
});

test('mantem descricao e credito em linhas separadas depois do nome e numero do Tico', () => {
  const exif = createStickerExif({ description: 'Descricao da figurinha', creatorName: 'Criador do teste' });
  const length = exif.readUIntLE(14, 4);
  const metadata = JSON.parse(exif.subarray(22, 22 + length).toString('utf8'));
  assert.equal(metadata['sticker-pack-publisher'], '\nDescri\u00e7\u00e3o: Descricao da figurinha\nFeito por: Criador do teste');
});

async function extractMetadata(buffer) {
  const image = new WebP.Image();
  await image.load(buffer);
  assert.ok(Buffer.isBuffer(image.exif), 'WebP deve ter um chunk EXIF');

  const length = image.exif.readUIntLE(14, 4);
  const json = image.exif.subarray(22, 22 + length).toString('utf8');
  return { image, metadata: JSON.parse(json) };
}

test('adiciona nome e telefone do Tico a figurinhas WebP estáticas', async () => {
  const source = await sharp({
    create: {
      width: 256,
      height: 256,
      channels: 4,
      background: { r: 30, g: 120, b: 220, alpha: 1 },
    },
  }).webp().toBuffer();

  const result = await addTicoStickerMetadata(source);
  const { image, metadata } = await extractMetadata(result);

  assert.equal(image.hasAnim, false);
  assert.equal(metadata['sticker-pack-name'], STICKER_PACK_NAME);
  assert.ok(metadata['sticker-pack-name'].includes(STICKER_PACK_PHONE));
  assert.equal(metadata['sticker-pack-publisher'], '');
  assert.ok(metadata['sticker-pack-id']);
  assert.deepEqual(metadata.emojis, []);
  assert.equal((await sharp(result).metadata()).format, 'webp');
});

test('adiciona nome e telefone do Tico a figurinhas WebP animadas sem perder os quadros', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sticker-metadata-'));
  const sourcePath = path.join(dir, 'animated.webp');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'testsrc2=s=128x128:r=8:d=1',
      '-an',
      '-c:v', 'libwebp',
      '-lossless', '0',
      '-q:v', '60',
      '-loop', '0',
      '-vsync', '0',
      sourcePath,
    ], { stdio: 'ignore' });

    const source = fs.readFileSync(sourcePath);
    const sourceImage = new WebP.Image();
    await sourceImage.load(source);
    assert.equal(sourceImage.hasAnim, true);
    const originalFrames = sourceImage.frames.length;

    const result = await addTicoStickerMetadata(source);
    const { image, metadata } = await extractMetadata(result);

    assert.equal(image.hasAnim, true);
    assert.equal(image.frames.length, originalFrames);
    assert.equal(metadata['sticker-pack-name'], STICKER_PACK_NAME);
    assert.ok(metadata['sticker-pack-name'].includes(STICKER_PACK_PHONE));
    assert.equal(metadata['sticker-pack-publisher'], '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('intercepta envios normais e sonoros sem alterar o payload de áudio ou as opções', async () => {
  const source = await sharp({
    create: {
      width: 128,
      height: 128,
      channels: 3,
      background: '#bb44cc',
    },
  }).webp().toBuffer();
  const audio = { audio: Buffer.from('audio-test'), seconds: 1, mimetype: 'audio/ogg' };
  const options = { quoted: { key: { id: 'quoted-message' } } };
  const sock = {
    sent: [],
    async sendMessage(...args) {
      this.sent.push(args);
      return { key: { id: 'sent-message' } };
    },
  };

  assert.equal(installTicoStickerMetadata(sock), true);
  assert.equal(installTicoStickerMetadata(sock), false);

  await sock.sendMessage('group@g.us', {
    sticker: source,
    stickerAudio: audio,
  }, options);

  assert.equal(sock.sent.length, 1);
  const [jid, payload, sentOptions] = sock.sent[0];
  assert.equal(jid, 'group@g.us');
  assert.deepEqual(payload.stickerAudio, audio);
  assert.equal(sentOptions, options);
  assert.notDeepEqual(payload.sticker, source);

  const { metadata } = await extractMetadata(payload.sticker);
  assert.equal(metadata['sticker-pack-name'], STICKER_PACK_NAME);
  assert.ok(metadata['sticker-pack-name'].includes(STICKER_PACK_PHONE));
  assert.equal(metadata['sticker-pack-publisher'], '');

  const textPayload = { text: 'mensagem normal' };
  await sock.sendMessage('group@g.us', textPayload, options);
  assert.equal(sock.sent[1][1], textPayload);
});

test('permite descrição e crédito sem remover nome ou telefone oficiais do Tico', async () => {
  const source = await sharp({
    create: { width: 128, height: 128, channels: 3, background: '#44aa88' },
  }).webp().toBuffer();
  const sock = {
    sent: [],
    async sendMessage(...args) { this.sent.push(args); return true; },
  };
  installTicoStickerMetadata(sock);

  await sock.sendMessage('group@g.us', createTicoStickerMessage(source, {
    description: 'Minha descrição personalizada',
    creatorName: 'Fulano',
  }));

  const metadata = (await extractMetadata(sock.sent[0][1].sticker)).metadata;
  assert.equal(metadata['sticker-pack-name'], STICKER_PACK_NAME);
  assert.ok(metadata['sticker-pack-name'].includes(STICKER_PACK_PHONE));
  assert.match(metadata['sticker-pack-publisher'], /Descrição: Minha descrição personalizada/);
  assert.match(metadata['sticker-pack-publisher'], /Feito por: Fulano/);
  assert.equal(Object.getOwnPropertySymbols(sock.sent[0][1]).length, 0);
});

test('preserva o áudio da figurinha sonora e adiciona o nome de quem a criou', async () => {
  const source = await sharp({
    create: { width: 128, height: 128, channels: 3, background: '#55aa77' },
  }).webp().toBuffer();
  const audio = { audio: Buffer.from('sound-sticker-audio'), seconds: 2, mimetype: 'audio/ogg' };
  const sock = {
    sent: [],
    async sendMessage(...args) { this.sent.push(args); return true; },
  };
  installTicoStickerMetadata(sock);

  await sock.sendMessage('group@g.us', createTicoStickerMessage({
    sticker: source,
    stickerAudio: audio,
  }, { creatorName: 'Fulano' }));

  const payload = sock.sent[0][1];
  assert.deepEqual(payload.stickerAudio, audio);
  const metadata = (await extractMetadata(payload.sticker)).metadata;
  assert.match(metadata['sticker-pack-publisher'], /Feito por: Fulano/);
});

test('preserva o crédito do criador no envio sonoro através do cartão visual do Tico', async () => {
  const source = await sharp({
    create: { width: 128, height: 128, channels: 3, background: '#5577aa' },
  }).webp().toBuffer();
  const audio = { audio: Buffer.from('sound-sticker-audio'), seconds: 2, mimetype: 'audio/ogg' };
  const sock = {
    sent: [],
    async sendMessage(...args) { this.sent.push(args); return true; },
  };
  installTicoStickerMetadata(sock);
  const decoratedSock = envolverSocketTico(sock);

  await decoratedSock.sendMessage('group@g.us', createTicoStickerMessage({
    sticker: source,
    stickerAudio: audio,
  }, { creatorName: 'Criador do teste' }));

  const payload = sock.sent[0][1];
  assert.deepEqual(payload.stickerAudio, audio);
  const metadata = (await extractMetadata(payload.sticker)).metadata;
  assert.match(metadata['sticker-pack-publisher'], /Feito por: Criador do teste/);
});

test('mantém os metadados padrão quando não há renomeação', async () => {
  const source = await sharp({
    create: { width: 64, height: 64, channels: 3, background: '#336699' },
  }).webp().toBuffer();
  const metadata = (await extractMetadata(await addTicoStickerMetadata(source))).metadata;
  assert.equal(metadata['sticker-pack-name'], STICKER_PACK_NAME);
  assert.ok(metadata['sticker-pack-name'].includes(STICKER_PACK_PHONE));
  assert.equal(metadata['sticker-pack-publisher'], '');
});

test('preserva o envio caso o conteúdo não seja um WebP em buffer', async () => {
  const sock = {
    sent: [],
    async sendMessage(...args) {
      this.sent.push(args);
      return true;
    },
  };
  installTicoStickerMetadata(sock);

  const payload = { sticker: 'https://example.invalid/sticker.webp' };
  await sock.sendMessage('group@g.us', payload);
  assert.equal(sock.sent[0][1], payload);
});
