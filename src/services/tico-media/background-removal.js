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

const MAX_BACKGROUND_REMOVAL_PIXELS = 8_000_000;
// Evita acumular imagens descompactadas e filas grandes no mesmo processo.
let backgroundRemovalActive = false;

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
  if (backgroundRemovalActive) {
    const error = new Error('Removedor de fundo ocupado.');
    error.code = 'EBACKGROUND_BUSY';
    throw error;
  }

  backgroundRemovalActive = true;
  try {
    return await removerCorSolida(buffer, options);
  } catch (error) {
    if (/pixel limit/i.test(error.message)) {
      const sizeError = new Error('Imagem acima do limite de 8 megapixels.');
      sizeError.code = 'EBACKGROUND_PIXELS';
      throw sizeError;
    }
    throw error;
  } finally {
    backgroundRemovalActive = false;
  }
}

async function removerCorSolida(buffer, options) {
  const tolerance = Number.isFinite(options.tolerance) ? options.tolerance : 35;
  const minimumRatio = Number.isFinite(options.minimumRatio) ? options.minimumRatio : 0.03;
  const minimumPixels = Number.isFinite(options.minimumPixels) ? options.minimumPixels : 32;
  const { data, info } = await sharp(buffer, { limitInputPixels: MAX_BACKGROUND_REMOVAL_PIXELS })
    .rotate()
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  if (channels !== 4 || width < 2 || height < 2) return null;

  const totalPixels = width * height;
  // Confirme uma cor de fundo uniforme em pelo menos três dos quatro cantos.
  // Não tente segmentar fotografias complexas ou adivinhar o objeto.
  const corners = [0, width - 1, (height - 1) * width, totalPixels - 1];
  const colorAt = index => Array.from(data.subarray(index * channels, index * channels + 3));
  const closeTo = (index, color) => {
    const offset = index * channels;
    return Math.abs(data[offset] - color[0]) <= tolerance &&
      Math.abs(data[offset + 1] - color[1]) <= tolerance &&
      Math.abs(data[offset + 2] - color[2]) <= tolerance;
  };
  const matchingCorners = color => corners.filter(index =>
    data[index * channels + 3] >= 250 && closeTo(index, color));
  const reference = corners
    .filter(index => data[index * channels + 3] >= 250)
    .map(colorAt)
    .find(color => matchingCorners(color).length >= 3);
  if (!reference) return null;

  // Uma cor de canto isolada não significa que o fundo seja uniforme.
  let matchingEdges = 0;
  let totalEdges = 0;
  const inspectEdge = index => {
    totalEdges += 1;
    if (closeTo(index, reference) && data[index * channels + 3] >= 250) matchingEdges += 1;
  };
  for (let x = 0; x < width; x += 1) {
    inspectEdge(x);
    inspectEdge((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    inspectEdge(y * width);
    inspectEdge(y * width + width - 1);
  }
  if (matchingEdges / totalEdges < 0.65) return null;

  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let head = 0;
  let tail = 0;
  let removedPixels = 0;

  const enqueue = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const pixelIndex = y * width + x;
    if (visited[pixelIndex]) return;
    if (!closeTo(pixelIndex, reference)) return;
    visited[pixelIndex] = 1;
    queue[tail++] = pixelIndex;
  };

  for (const index of matchingCorners(reference)) enqueue(index % width, Math.floor(index / width));
  while (head < tail) {
    const pixelIndex = queue[head++];
    const alphaIndex = pixelIndex * channels + 3;
    if (data[alphaIndex] >= 250) removedPixels += 1;
    data[alphaIndex] = 0;
    const x = pixelIndex % width;
    const y = Math.floor(pixelIndex / width);
    enqueue(x + 1, y);
    enqueue(x - 1, y);
    enqueue(x, y + 1);
    enqueue(x, y - 1);
  }

  const ratio = removedPixels / totalPixels;
  if (removedPixels < minimumPixels || ratio < minimumRatio) return null;
  // Não entregue uma imagem inteiramente transparente como sucesso.
  let foregroundPixels = 0;
  for (let index = 3; index < data.length; index += channels) {
    if (data[index] >= 250) foregroundPixels += 1;
  }
  if (foregroundPixels < Math.max(1, Math.ceil(totalPixels * 0.001))) return null;

  const result = await sharp(data, { raw: { width, height, channels } }).png().toBuffer();
  await validarImagemComFundoRemovido(result);
  return result;
}

module.exports = {
  MAX_BACKGROUND_REMOVAL_PIXELS,
  REMBG_CONFIG_PATH,
  removerFundoComIA,
  contarPixelsTransparentes,
  validarImagemComFundoRemovido,
  removerFundoCorSolida,
};
