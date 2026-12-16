'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');

const {
  normalizeMp3Metadata,
  buildMp3MetadataArgs,
  embedMp3Metadata,
  buildTicoDocumentFileName,
} = require('../../src/utils/mp3-metadata');

test('normaliza tags com título, artista original e identificação do Tico', () => {
  const tags = normalizeMp3Metadata({
    title: 'Música Exemplo',
    artist: 'Artista Original',
    album: 'Álbum Exemplo',
  });

  assert.deepEqual(tags, {
    title: 'Música Exemplo',
    artist: 'Artista Original',
    publisher: 'Tico',
    encoded_by: 'Tico',
    comment: 'Áudio disponibilizado pelo Tico',
    album: 'Álbum Exemplo',
  });
});

test('usa Tico como artista apenas quando a origem não informa um artista', () => {
  assert.equal(normalizeMp3Metadata({ title: 'Faixa' }).artist, 'Tico');
});

test('recusa faixa sem título e limita os valores dos metadados', () => {
  assert.throws(() => normalizeMp3Metadata({ title: '   ' }), /título da música é obrigatório/i);
  assert.equal(normalizeMp3Metadata({ title: 'A'.repeat(400) }).title.length, 240);
});

test('monta argumentos FFmpeg sem shell e preserva o fluxo de áudio', () => {
  const args = buildMp3MetadataArgs('entrada.mp3', 'saida.mp3', {
    title: 'Música; Exemplo',
    artist: 'Artista',
  });

  assert.ok(args.includes('-c:a'));
  assert.ok(args.includes('copy'));
  assert.ok(args.includes('-id3v2_version'));
  assert.ok(args.includes('3'));
  assert.ok(args.includes('title=Música; Exemplo'));
  assert.ok(args.includes('publisher=Tico'));
  assert.ok(args.includes('comment=Áudio disponibilizado pelo Tico'));
});

test('cria nome de documento com título, identificação Tico e extensão MP3', () => {
  assert.equal(buildTicoDocumentFileName('Música: Exemplo/ ao vivo'), 'Música Exemplo ao vivo - Tico.mp3');
  assert.equal(buildTicoDocumentFileName('   '), 'Musica - Tico.mp3');
});

test('grava tags ID3 no MP3 sem recodificar o áudio', {
  skip: (() => {
    try {
      const bin = require('ffmpeg-static');
      return !bin || !fs.existsSync(bin);
    } catch {
      return true;
    }
  })(),
}, async () => {
  const ffmpegBin = require('ffmpeg-static');
  const ffprobeStatic = require('ffprobe-static');
  const ffprobeBin = ffprobeStatic?.path;
  assert.ok(ffprobeBin && fs.existsSync(ffprobeBin), 'ffprobe-static precisa estar disponível para validar as tags.');

  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tico-mp3-metadata-test-'));
  const originalPath = path.join(dir, 'original.mp3');
  try {
    execFileSync(ffmpegBin, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
      '-t', '0.35', '-c:a', 'libmp3lame', '-q:a', '9',
      originalPath,
    ], { windowsHide: true });

    const originalStat = await fs.promises.stat(originalPath);
    const original = await fs.promises.readFile(originalPath);
    const tagged = await embedMp3Metadata(original, {
      title: 'Música de Teste',
      artist: 'Artista de Teste',
      album: 'Álbum de Teste',
    }, { ffmpegBin });

    const taggedPath = path.join(dir, 'tagged.mp3');
    await fs.promises.writeFile(taggedPath, tagged);
    const probe = execFileSync(ffprobeBin, [
      '-v', 'error',
      '-show_entries', 'format_tags=title,artist,album,publisher,encoded_by,comment',
      '-of', 'json',
      taggedPath,
    ], { encoding: 'utf8', windowsHide: true });
    const tags = JSON.parse(probe).format.tags || {};

    assert.equal(tags.title, 'Música de Teste');
    assert.equal(tags.artist, 'Artista de Teste');
    assert.equal(tags.album, 'Álbum de Teste');
    assert.equal(tags.publisher, 'Tico');
    assert.equal(tags.encoded_by, 'Tico');
    assert.match(tags.comment, /Tico/);
    assert.ok(tagged.length > 0);
    assert.ok(originalStat.size > 0);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});
