'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const {
  contarPixelsTransparentes,
  validarImagemComFundoRemovido,
  removerFundoCorSolida,
  removerFundoComIA,
} = require('../../src/utils/background-removal');

test('remove uma cor uniforme ligada às bordas e gera PNG transparente', async () => {
  const background = await sharp({
    create: { width: 80, height: 80, channels: 3, background: { r: 250, g: 250, b: 250 } },
  }).png().toBuffer();
  const subject = await sharp({
    create: { width: 28, height: 28, channels: 4, background: { r: 220, g: 30, b: 40, alpha: 1 } },
  }).png().toBuffer();
  const source = await sharp(background)
    .composite([{ input: subject, left: 26, top: 26 }])
    .png().toBuffer();

  const result = await removerFundoCorSolida(source);

  assert.ok(Buffer.isBuffer(result));
  assert.notDeepEqual(result, source);
  const transparency = await contarPixelsTransparentes(result);
  assert.ok(transparency.ratio > 0.5, 'a maior parte do fundo branco deve ficar transparente');
  await validarImagemComFundoRemovido(result);
});

test('não declara sucesso em imagem sem fundo uniforme quando o flood fill quase nada remove', async () => {
  const width = 64;
  const height = 64;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 3;
      pixels[index] = (x * 37 + y * 19) % 256;
      pixels[index + 1] = (x * 71 + y * 43) % 256;
      pixels[index + 2] = (x * 13 + y * 97) % 256;
    }
  }
  pixels[0] = 0;
  pixels[1] = 0;
  pixels[2] = 0;
  const source = await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();

  const result = await removerFundoCorSolida(source);
  assert.equal(result, null);
});

test('rejeita imagem opaca que não recebeu transparência', async () => {
  const source = await sharp({
    create: { width: 32, height: 32, channels: 3, background: { r: 70, g: 120, b: 180 } },
  }).png().toBuffer();

  await assert.rejects(validarImagemComFundoRemovido(source), /não removeu uma área suficiente|não é um PNG com transparência/);
});

test('nao apaga uma imagem monocromatica inteira', async () => {
  const source = await sharp({
    create: { width: 64, height: 64, channels: 3, background: '#888888' },
  }).png().toBuffer();
  assert.equal(await removerFundoCorSolida(source), null);
});

test('preserva objeto e pixels de mesma cor separados das bordas', async () => {
  const subject = await sharp({
    create: { width: 32, height: 32, channels: 3, background: '#e02424' },
  }).png().toBuffer();
  const center = await sharp({
    create: { width: 6, height: 6, channels: 3, background: '#ffffff' },
  }).png().toBuffer();
  const source = await sharp({
    create: { width: 80, height: 80, channels: 3, background: '#ffffff' },
  }).composite([{ input: subject, left: 24, top: 24 }, { input: center, left: 37, top: 37 }])
    .png().toBuffer();
  const result = await removerFundoCorSolida(source);
  assert.ok(result);
  const { data, info } = await sharp(result).raw().toBuffer({ resolveWithObject: true });
  const alpha = (x, y) => data[(y * info.width + x) * info.channels + 3];
  assert.equal(alpha(0, 0), 0);
  assert.equal(alpha(25, 25), 255);
  assert.equal(alpha(39, 39), 255);
});

test('recusa cantos distintos e imagem invalida', async () => {
  const bg = await sharp({
    create: { width: 80, height: 80, channels: 3, background: '#ffffff' },
  }).png().toBuffer();
  const patch = color => sharp({
    create: { width: 12, height: 12, channels: 3, background: color },
  }).png().toBuffer();
  const source = await sharp(bg).composite([
    { input: await patch('#ff0000'), top: 0, left: 0 },
    { input: await patch('#0000ff'), top: 0, left: 68 },
  ]).png().toBuffer();
  assert.equal(await removerFundoCorSolida(source), null);
  await assert.rejects(removerFundoCorSolida(Buffer.from('bad data')));
});

test('nao contabiliza transparencia antiga como nova remocao', async () => {
  const source = await sharp({
    create: { width: 80, height: 80, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  }).png().toBuffer();
  assert.equal(await removerFundoCorSolida(source), null);
});

test('rejeita imagem comprimida pequena com mais de 8 megapixels e libera processamento', async () => {
  const oversized = await sharp({
    create: { width: 3000, height: 3000, channels: 3, background: '#ffffff' },
  }).png().toBuffer();
  assert.ok(oversized.length < 20 * 1024 * 1024);
  await assert.rejects(removerFundoCorSolida(oversized), error => error.code === 'EBACKGROUND_PIXELS');
  const normal = await sharp({
    create: { width: 64, height: 64, channels: 3, background: '#ffffff' },
  }).png().toBuffer();
  assert.equal(await removerFundoCorSolida(normal), null);
});

test('limita a uma decodificacao concorrente, sem deixar fila de imagens em memoria', async () => {
  const source = await sharp({
    create: { width: 64, height: 64, channels: 3, background: '#ffffff' },
  }).png().toBuffer();
  const processing = removerFundoCorSolida(source);
  await assert.rejects(removerFundoCorSolida(source), error => error.code === 'EBACKGROUND_BUSY');
  assert.equal(await processing, null);
  assert.equal(await removerFundoCorSolida(source), null);
});

test('informa claramente quando o runtime rembg não está instalado', async () => {
  const source = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 80, g: 100, b: 120 } },
  }).png().toBuffer();
  const configPath = require('node:path').join(require('node:os').tmpdir(), 'tico-rembg-config-inexistente.json');
  await assert.rejects(
    removerFundoComIA(source, { configPath }),
    error => error.code === 'EREMBG_NOT_INSTALLED',
  );
});
