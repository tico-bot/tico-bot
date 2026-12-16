'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createLocalMediaCache } = require('../../../src/handlers/utilidade/media-cache-local');

function makeCache(options = {}) {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.tico-media-cache-test-'));
  const cache = createLocalMediaCache({
    root,
    enabled: true,
    maxBytes: 1024 * 1024,
    ...options,
  });
  return {
    cache,
    root,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('guarda MP3, miniatura e metadados em pastas próprias e recupera pela pesquisa', async () => {
  const fixture = makeCache();
  try {
    const audioBuffer = Buffer.from('audio-mp3');
    const thumbnailBuffer = Buffer.from('thumbnail-jpg');
    const meta = {
      id: 'youtube-video-123',
      title: 'Música de teste',
      uploader: 'Artista',
      duration: 210,
      webpage_url: 'https://www.youtube.com/watch?v=123',
      formats: [{ format_id: 'large-unused-metadata' }],
      tags: ['pop', 'rock'],
    };

    const saved = await fixture.cache.saveAudio('MÚSICA de teste!!!', {
      audioBuffer,
      thumbnailBuffer,
      meta,
    });
    assert.ok(saved?.cacheKey);
    assert.ok(fs.existsSync(path.join(fixture.root, 'Audio', saved.cacheKey + '.mp3')));
    assert.ok(fs.existsSync(path.join(fixture.root, 'Thumbnails', saved.cacheKey + '.jpg')));
    assert.ok(fs.existsSync(path.join(fixture.root, 'Metadata', saved.cacheKey + '.json')));
    assert.ok(fs.existsSync(path.join(fixture.root, 'index.json')));

    const libraryRoot = path.join(fixture.root, 'Biblioteca Musical');
    assert.ok(fs.existsSync(path.join(libraryRoot, 'Por Artista', 'Artista')));
    assert.ok(fs.existsSync(path.join(libraryRoot, 'Por Gênero', 'Pop')));
    assert.ok(fs.existsSync(path.join(libraryRoot, 'Por Gênero', 'Rock')));
    assert.ok(fs.existsSync(path.join(libraryRoot, 'Catálogo', 'catalogo.csv')));
    const linkedAudio = path.join(libraryRoot, 'Por Artista', 'Artista',
      'Música de teste [' + saved.cacheKey.slice(0, 12) + '].mp3');
    const cachedAudio = path.join(fixture.root, 'Audio', saved.cacheKey + '.mp3');
    assert.equal(fs.statSync(linkedAudio).ino, fs.statSync(cachedAudio).ino,
      'a biblioteca deve usar hard links em vez de duplicar o MP3');
    assert.equal((await fixture.cache.getLibraryStats()).total, 1);

    const cached = await fixture.cache.getAudio('musica de teste');
    assert.deepEqual(cached.audioBuffer, audioBuffer);
    assert.deepEqual(cached.thumbnailBuffer, thumbnailBuffer);
    assert.equal(cached.meta.title, 'Música de teste');
    assert.equal(cached.meta.uploader, 'Artista');
    assert.equal(cached.meta.formats, undefined, 'não deve guardar a lista grande de formatos');
    assert.equal(cached.cacheKey, saved.cacheKey);
  } finally {
    fixture.cleanup();
  }
});

test('identifica MC/DJ como artista e não confunde o nome de um artista com gênero musical', async () => {
  const fixture = makeCache();
  try {
    const mc = await fixture.cache.saveAudio('Apaixonou Eu MC CJ', {
      audioBuffer: Buffer.from('mc-audio'),
      meta: {
        id: 'mc-cj-id',
        title: '(AUDIO 8D) Apaixonou Eu - MC CJ [USE FONES]',
        uploader: 'Canal Aleatório',
        tags: ['funk'],
      },
    });
    const baco = await fixture.cache.saveAudio('Baco Exu do Blues Minha Faixa', {
      audioBuffer: Buffer.from('baco-audio'),
      meta: {
        id: 'baco-id',
        title: 'Baco Exu do Blues - Minha Faixa',
        artist: 'Baco Exu do Blues',
        tags: ['baco', 'exu do blues', 'baco exu do blues', 'rap', 'hip hop'],
      },
    });
    const catalog = JSON.parse(fs.readFileSync(
      path.join(fixture.root, 'Biblioteca Musical', 'Catálogo', 'catalogo.json'),
      'utf8'
    ));
    const mcEntry = catalog.entries.find(entry => entry.cacheKey === mc.cacheKey);
    const bacoEntry = catalog.entries.find(entry => entry.cacheKey === baco.cacheKey);

    assert.equal(mcEntry.artist, 'MC CJ');
    assert.equal(mcEntry.title, 'Apaixonou Eu');
    assert.deepEqual(bacoEntry.genres, ['Rap / Hip-hop']);
  } finally {
    fixture.cleanup();
  }
});

test('reconstrói as pastas e o catálogo a partir dos metadados do cache', async () => {
  const fixture = makeCache();
  try {
    const saved = await fixture.cache.saveAudio('Sertanejo Teste', {
      audioBuffer: Buffer.from('audio-rebuild'),
      meta: {
        id: 'rebuild-id',
        title: 'Artista Teste - Sertanejo Teste',
        tags: ['sertanejo', 'música brasileira'],
      },
    });
    const libraryRoot = path.join(fixture.root, 'Biblioteca Musical');
    fs.rmSync(libraryRoot, { recursive: true, force: true });

    const stats = await fixture.cache.rebuildLibrary();
    assert.equal(stats.total, 1);
    assert.equal(stats.genres, 1);
    assert.ok(fs.existsSync(path.join(libraryRoot, 'Por Artista', 'Artista Teste')));
    assert.ok(fs.existsSync(path.join(libraryRoot, 'Por Gênero', 'Sertanejo')));
    assert.ok(fs.existsSync(path.join(libraryRoot, 'Catálogo', 'catalogo.json')));
    assert.ok(fs.existsSync(path.join(libraryRoot, 'Por Artista', 'Artista Teste',
      'Sertanejo Teste [' + saved.cacheKey.slice(0, 12) + '].mp3')));
  } finally {
    fixture.cleanup();
  }
});

test('guarda e recupera o MP4 associado à mesma faixa', async () => {
  const fixture = makeCache();
  try {
    const saved = await fixture.cache.saveAudio('faixa em video', {
      audioBuffer: Buffer.from('audio'),
      meta: { id: 'video-id', title: 'Faixa em vídeo' },
    });
    const videoBuffer = Buffer.from('video-mp4');

    assert.equal(await fixture.cache.saveVideo(saved.cacheKey, videoBuffer), true);
    assert.deepEqual(await fixture.cache.getVideo(saved.cacheKey), videoBuffer);
    assert.ok(fs.existsSync(path.join(fixture.root, 'Video', saved.cacheKey + '.mp4')));
  } finally {
    fixture.cleanup();
  }
});

test('remove o item menos utilizado quando o limite de espaço é excedido', async () => {
  let clock = 100;
  const fixture = makeCache({ maxBytes: 6, now: () => clock });
  try {
    await fixture.cache.saveAudio('faixa antiga', {
      audioBuffer: Buffer.from('1234'),
      meta: { id: 'old-id', title: 'Antiga', artist: 'Artista Antiga' },
    });
    clock = 200;
    await fixture.cache.saveAudio('faixa recente', {
      audioBuffer: Buffer.from('5678'),
      meta: { id: 'new-id', title: 'Recente', artist: 'Artista Recente' },
    });

    assert.equal(await fixture.cache.getAudio('faixa antiga'), null);
    assert.equal(await fixture.cache.getAudioBySourceId('old-id'), null);
    assert.deepEqual((await fixture.cache.getAudio('faixa recente')).audioBuffer, Buffer.from('5678'));
    assert.equal((await fixture.cache.getLibraryStats()).total, 1, 'a biblioteca também deve remover a faixa expirada');
    assert.equal(
      fs.existsSync(path.join(fixture.root, 'Biblioteca Musical', 'Por Artista', 'Artista Antiga')),
      false,
      'pastas de artista que ficaram vazias devem ser removidas'
    );
    assert.ok(await fixture.cache.getAudioBySourceId('new-id'));
  } finally {
    fixture.cleanup();
  }
});

test('serializa pedidos idênticos e permite apenas uma criação do cache', async () => {
  const fixture = makeCache();
  try {
    let downloads = 0;
    const request = () => fixture.cache.withQueryLock('A mesma música', async () => {
      const cached = await fixture.cache.getAudio('A mesma música');
      if (cached) return cached;
      downloads += 1;
      await new Promise(resolve => setTimeout(resolve, 15));
      await fixture.cache.saveAudio('A mesma música', {
        audioBuffer: Buffer.from('audio compartilhado'),
        meta: { id: 'same-video', title: 'A mesma música' },
      });
      return fixture.cache.getAudio('A mesma música');
    });

    const [first, second] = await Promise.all([request(), request()]);
    assert.equal(downloads, 1);
    assert.deepEqual(first.audioBuffer, second.audioBuffer);
  } finally {
    fixture.cleanup();
  }
});

test('cache desativado não cria diretórios nem grava arquivos', async () => {
  const root = path.join(process.cwd(), '.tico-media-cache-disabled-test');
  fs.rmSync(root, { recursive: true, force: true });
  const cache = createLocalMediaCache({ root, enabled: false });

  assert.equal(await cache.getAudio('música'), null);
  assert.equal(await cache.saveAudio('música', { audioBuffer: Buffer.from('audio') }), null);
  assert.equal(await cache.saveVideo('a'.repeat(64), Buffer.from('video')), false);
  assert.equal(cache.getTempPath('temp.mp3'), null);
  assert.equal(fs.existsSync(root), false);
});

test('variáveis de ambiente do Render desativam o cache mesmo num Windows com D:', () => {
  const previousRender = process.env.RENDER;
  const previousServiceId = process.env.RENDER_SERVICE_ID;
  const root = path.join(process.cwd(), '.tico-media-cache-render-test');
  fs.rmSync(root, { recursive: true, force: true });
  process.env.RENDER_SERVICE_ID = 'srv-test';
  try {
    const cache = createLocalMediaCache({ root });
    assert.equal(cache.enabled, false);
    assert.equal(cache.getTempPath('test.mp4'), null);
    assert.equal(fs.existsSync(root), false);
  } finally {
    if (previousRender === undefined) delete process.env.RENDER;
    else process.env.RENDER = previousRender;
    if (previousServiceId === undefined) delete process.env.RENDER_SERVICE_ID;
    else process.env.RENDER_SERVICE_ID = previousServiceId;
  }
});

test('nomes de pesquisa equivalentes são normalizados sem distinguir maiúsculas e acentos', () => {
  const fixture = makeCache();
  try {
    assert.equal(fixture.cache.normalizeQuery('  Árvore — Azul  '), 'arvore azul');
    assert.equal(fixture.cache.normalizeQuery('ARVORE AZUL'), 'arvore azul');
    assert.equal(fixture.cache.normalizeQuery('夜に駆ける'), '夜に駆ける');
  } finally {
    fixture.cleanup();
  }
});


test('identifica a mesma faixa pelo ID do YouTube e memoriza novas formas de pesquisa', async () => {
  const fixture = makeCache();
  try {
    const original = await fixture.cache.saveAudio('Numb Linkin Park', {
      audioBuffer: Buffer.from('audio-original'),
      meta: {
        id: 'youtube-stable-id',
        title: 'Numb',
        uploader: 'Linkin Park',
        webpage_url: 'https://www.youtube.com/watch?v=youtube-stable-id',
      },
    });

    const found = await fixture.cache.getAudioBySourceId('youtube-stable-id', 'Linkin Park Numb');
    assert.equal(found.cacheKey, original.cacheKey);
    assert.deepEqual(found.audioBuffer, Buffer.from('audio-original'));

    const byNewAlias = await fixture.cache.getAudio('Linkin Park Numb');
    assert.equal(byNewAlias.cacheKey, original.cacheKey);
    assert.deepEqual(byNewAlias.audioBuffer, Buffer.from('audio-original'));
  } finally {
    fixture.cleanup();
  }
});

test('serializa trabalhos diferentes que resolvem para o mesmo ID de origem', async () => {
  const fixture = makeCache();
  try {
    let downloads = 0;
    const createOrReuse = (query) => fixture.cache.withSourceLock('one-youtube-id', async () => {
      const cached = await fixture.cache.getAudioBySourceId('one-youtube-id', query);
      if (cached) return cached;
      downloads += 1;
      await new Promise(resolve => setTimeout(resolve, 15));
      await fixture.cache.saveAudio(query, {
        audioBuffer: Buffer.from('same-track'),
        meta: { id: 'one-youtube-id', title: 'Same track' },
      });
      return fixture.cache.getAudioBySourceId('one-youtube-id', query);
    });

    const [first, second] = await Promise.all([
      createOrReuse('Numb Linkin Park'),
      createOrReuse('Linkin Park Numb'),
    ]);
    assert.equal(downloads, 1);
    assert.equal(first.cacheKey, second.cacheKey);
  } finally {
    fixture.cleanup();
  }
});


test('reconstrói o índice de IDs de origem ao actualizar um índice antigo', async () => {
  const fixture = makeCache();
  try {
    const saved = await fixture.cache.saveAudio('faixa legada', {
      audioBuffer: Buffer.from('legacy-audio'),
      meta: { id: 'legacy-youtube-id', title: 'Faixa legada' },
    });
    fs.writeFileSync(
      path.join(fixture.root, 'index.json'),
      JSON.stringify({ version: 1, aliases: { 'faixa legada': saved.cacheKey } }),
      'utf8'
    );

    const cached = await fixture.cache.getAudioBySourceId('legacy-youtube-id', 'faixa antiga');
    assert.deepEqual(cached.audioBuffer, Buffer.from('legacy-audio'));
    const upgradedIndex = JSON.parse(fs.readFileSync(path.join(fixture.root, 'index.json'), 'utf8'));
    assert.equal(upgradedIndex.version, 2);
    assert.equal(upgradedIndex.sourceIds['legacy-youtube-id'], saved.cacheKey);
  } finally {
    fixture.cleanup();
  }
});
