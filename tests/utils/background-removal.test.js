'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const {
  contarPixelsTransparentes,
  validarImagemComFundoRemovido,
  removerFundoComIA,
  removerFundoCorSolida,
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
