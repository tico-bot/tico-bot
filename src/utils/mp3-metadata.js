'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);
const TICO_BRAND = 'Tico';

function cleanTag(value, maxLength = 500) {
  if (value === undefined || value === null) return '';
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function normalizeMp3Metadata(metadata = {}) {
  const title = cleanTag(metadata.title, 240);
  if (!title) throw new TypeError('O título da música é obrigatório para gravar os metadados.');

  const tags = {
    title,
    artist: cleanTag(metadata.artist, 240) || TICO_BRAND,
    publisher: TICO_BRAND,
    encoded_by: TICO_BRAND,
    comment: 'Áudio disponibilizado pelo Tico',
  };

  for (const field of ['album', 'genre', 'date', 'track']) {
    const value = cleanTag(metadata[field], 120);
    if (value) tags[field] = value;
  }

  return tags;
}

function buildMp3MetadataArgs(inputPath, outputPath, metadata) {
  const tags = normalizeMp3Metadata(metadata);
  const args = [
    '-hide_banner',
    '-loglevel', 'error',
    '-y',
    '-i', inputPath,
    '-map', '0:a:0',
    '-vn',
    '-c:a', 'copy',
    '-map_metadata', '0',
    '-id3v2_version', '3',
    '-write_id3v1', '1',
  ];

  for (const [field, value] of Object.entries(tags)) {
    args.push('-metadata', `${field}=${value}`);
  }

  args.push(outputPath);
  return args;
}

async function embedMp3Metadata(audioBuffer, metadata, {
  ffmpegBin = 'ffmpeg',
  tempDir = os.tmpdir(),
  timeoutMs = 60_000,
  execute = execFileAsync,
} = {}) {
  if (!Buffer.isBuffer(audioBuffer) || audioBuffer.length === 0) {
    throw new TypeError('O áudio recebido para marcação é inválido.');
  }

  const id = crypto.randomUUID();
  const inputPath = path.join(tempDir, `tico-play-${id}-input.mp3`);
  const outputPath = path.join(tempDir, `tico-play-${id}-tagged.mp3`);

  try {
    await fs.promises.writeFile(inputPath, audioBuffer);
    const args = buildMp3MetadataArgs(inputPath, outputPath, metadata);
    await execute(ffmpegBin, args, {
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });

    const stat = await fs.promises.stat(outputPath);
    if (!stat.isFile() || stat.size === 0) {
      throw new Error('O FFmpeg não gerou o MP3 com metadados.');
    }

    return await fs.promises.readFile(outputPath);
  } catch (error) {
    const detail = error?.stderr ? String(error.stderr).trim().slice(-800) : error.message;
    throw new Error(`Não foi possível adicionar os metadados ao MP3: ${detail}`, { cause: error });
  } finally {
    await Promise.all([
      fs.promises.unlink(inputPath).catch(() => {}),
      fs.promises.unlink(outputPath).catch(() => {}),
    ]);
  }
}

function buildTicoDocumentFileName(title) {
  const safeTitle = cleanTag(title, 180)
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 120);

  return `${safeTitle || 'Musica'} - Tico.mp3`;
}

module.exports = {
  TICO_BRAND,
  cleanTag,
  normalizeMp3Metadata,
  buildMp3MetadataArgs,
  embedMp3Metadata,
  buildTicoDocumentFileName,
};
