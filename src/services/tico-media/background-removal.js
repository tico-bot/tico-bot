'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const sharp = require('sharp');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..', '..');
const REMBG_RUNTIME_DIR = path.join(PROJECT_ROOT, '.background-removal-runtime');
const REMBG_CONFIG_PATH = path.join(REMBG_RUNTIME_DIR, 'runtime.json');
const REMBG_WORKER_PATH = path.join(PROJECT_ROOT, 'src', 'scripts', 'remove-image-background.py');
const REMBG_TIMEOUT_MS = 120_000;

function executarPython(pythonPath, scriptPath, inputPath, outputPath, modulePath, options = {}) {
  const pythonPathParts = [modulePath, process.env.PYTHONPATH].filter(Boolean);
  const env = {
    ...process.env,
    PYTHONPATH: pythonPathParts.join(path.delimiter),
  };

  return new Promise((resolve, reject) => {
    execFile(
      pythonPath,
      [scriptPath, inputPath, outputPath],
      {
        env,
        timeout: options.timeout ?? REMBG_TIMEOUT_MS,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || stdout || error.message || 'falha desconhecida').trim();
          reject(new Error(detail.slice(-1200)));
          return;
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      },
    );
  });
}

async function contarPixelsTransparentes(buffer) {
  const { data, info } = await sharp(buffer, { limitInputPixels: 40_000_000 })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let transparentPixels = 0;
  for (let index = 3; index < data.length; index += info.channels) {
    if (data[index] < 250) transparentPixels += 1;
  }
  return {
    transparentPixels,
    totalPixels: info.width * info.height,
    ratio: transparentPixels / Math.max(1, info.width * info.height),
  };
}

async function validarImagemComFundoRemovido(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) {
    throw new Error('O processador não devolveu uma imagem válida.');
  }
  const metadata = await sharp(buffer, { limitInputPixels: 40_000_000 }).metadata();
  if (metadata.format !== 'png' || !metadata.hasAlpha) {
    throw new Error('O resultado não é um PNG com transparência.');
  }
  const transparency = await contarPixelsTransparentes(buffer);
  const minimumPixels = Math.max(32, Math.ceil(transparency.totalPixels * 0.001));
  if (transparency.transparentPixels < minimumPixels) {
    throw new Error('O processador não removeu uma área suficiente do fundo.');
  }
  return transparency;
}

async function removerFundoComIA(buffer, options = {}) {
  const configPath = options.configPath || REMBG_CONFIG_PATH;
  if (!fs.existsSync(configPath)) {
    const error = new Error('O runtime de remoção por IA não está instalado.');
    error.code = 'EREMBG_NOT_INSTALLED';
    throw error;
  }

  let config;
  try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (error) {
    throw new Error('A configuração do runtime rembg está inválida: ' + error.message);
  }
  if (!config?.pythonPath || !config?.modulePath || !fs.existsSync(config.pythonPath) ||
      !fs.existsSync(config.modulePath)) {
    throw new Error('O interpretador ou os módulos do runtime rembg não foram encontrados.');
  }

  const workerPath = options.workerPath || REMBG_WORKER_PATH;
  if (!fs.existsSync(workerPath)) throw new Error('O script de remoção de fundo não foi encontrado.');

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sfundo-'));
  const inputPath = path.join(tempDir, 'input.png');
  const outputPath = path.join(tempDir, 'output.png');
  try {
    const normalized = await sharp(buffer, { limitInputPixels: 40_000_000 })
      .rotate()
      .png()
      .toBuffer();
    fs.writeFileSync(inputPath, normalized);
    await executarPython(
      config.pythonPath, workerPath, inputPath, outputPath, config.modulePath,
      { timeout: options.timeout },
    );
    if (!fs.existsSync(outputPath)) throw new Error('O rembg terminou sem gerar o PNG de saída.');
    const result = fs.readFileSync(outputPath);
    await validarImagemComFundoRemovido(result);
    return result;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function removerFundoCorSolida(buffer, options = {}) {
  const tolerance = Number.isFinite(options.tolerance) ? options.tolerance : 35;
  const minimumRatio = Number.isFinite(options.minimumRatio) ? options.minimumRatio : 0.03;
  const minimumPixels = Number.isFinite(options.minimumPixels) ? options.minimumPixels : 32;
  const { data, info } = await sharp(buffer, { limitInputPixels: 40_000_000 })
    .rotate()
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  if (channels !== 4 || width < 2 || height < 2) return null;

  const totalPixels = width * height;
  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  const background = [data[0], data[1], data[2]];
  let head = 0;
  let tail = 0;
  let removedPixels = 0;

  const enqueue = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const pixelIndex = y * width + x;
    if (visited[pixelIndex]) return;
    const byteIndex = pixelIndex * channels;
    const close = Math.abs(data[byteIndex] - background[0]) <= tolerance &&
      Math.abs(data[byteIndex + 1] - background[1]) <= tolerance &&
      Math.abs(data[byteIndex + 2] - background[2]) <= tolerance;
    if (!close) return;
    visited[pixelIndex] = 1;
    queue[tail++] = pixelIndex;
  };

  enqueue(0, 0);
  while (head < tail) {
    const pixelIndex = queue[head++];
    data[pixelIndex * channels + 3] = 0;
    removedPixels += 1;
    const x = pixelIndex % width;
    const y = Math.floor(pixelIndex / width);
    enqueue(x + 1, y);
    enqueue(x - 1, y);
    enqueue(x, y + 1);
    enqueue(x, y - 1);
  }

  const ratio = removedPixels / totalPixels;
  if (removedPixels < minimumPixels || ratio < minimumRatio) return null;

  const result = await sharp(data, { raw: { width, height, channels } }).png().toBuffer();
  await validarImagemComFundoRemovido(result);
  return result;
}

module.exports = {
  REMBG_CONFIG_PATH,
  contarPixelsTransparentes,
  validarImagemComFundoRemovido,
  removerFundoComIA,
  removerFundoCorSolida,
};
