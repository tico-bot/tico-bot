'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  createPlaylistAudioStorage,
  DEFAULT_MAX_AUDIO_BYTES,
} = require('../../../src/services/tico-media/playlist-storage');

function createFixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-playlist-audio-'));
  const storage = createPlaylistAudioStorage({
    root,
    enabled: true,
    ...options,
  });
  return {
    root,
    storage,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('persiste o MP3 numa área permanente e recupera o mesmo conteúdo', async () => {
  const fixture = createFixture();
  try {
    const audioBuffer = Buffer.from('playlist-permanent-audio');
    const saved = await fixture.storage.saveAudio({
      cacheKey: 'a'.repeat(64),
      sourceId: 'youtube-track-1',
      audioBuffer,
    });

    assert.equal(saved.assetId, 'a'.repeat(64));
    assert.equal(saved.created, true);
    assert.equal(path.dirname(saved.filePath), fixture.root);
    assert.deepEqual(await fixture.storage.getAudio(saved.assetId), audioBuffer);
    assert.equal(await fixture.storage.hasAudio(saved.assetId), true);
  } finally {
    fixture.cleanup();
  }
});

test('deduplica o arquivo quando a mesma música é salva novamente', async () => {
  const fixture = createFixture();
  try {
    const audioBuffer = Buffer.from('shared-audio');
    const first = await fixture.storage.saveAudio({
      sourceId: 'youtube-track-shared',
      audioBuffer,
    });
    const second = await fixture.storage.saveAudio({
      sourceId: 'youtube-track-shared',
      audioBuffer,
    });

    assert.equal(first.assetId, second.assetId);
    assert.equal(first.filePath, second.filePath);
    assert.equal(second.created, false);
    assert.equal(fs.readdirSync(fixture.root).filter(name => name.endsWith('.mp3')).length, 1);
  } finally {
    fixture.cleanup();
  }
});

test('usa hash do conteúdo quando a faixa não tem cacheKey ou ID de origem', async () => {
  const fixture = createFixture();
  try {
    const audioBuffer = Buffer.from('content-hash-audio');
    const saved = await fixture.storage.saveAudio({ audioBuffer });
    assert.equal(saved.assetId, fixture.storage.resolveAssetId({ audioBuffer }));
    assert.equal(await fixture.storage.hasAudio(saved.assetId), true);
  } finally {
    fixture.cleanup();
  }
});

test('recusa identificadores inseguros e áudio inválido ou acima do limite', async () => {
  const fixture = createFixture({ maxAudioBytes: 4 });
  try {
    assert.equal(fixture.storage.getAssetPath('..\\outside'), null);
    await assert.rejects(
      fixture.storage.saveAudio({ audioBuffer: Buffer.alloc(0) }),
      /Buffer não vazio/u
    );
    await assert.rejects(
      fixture.storage.saveAudio({ audioBuffer: Buffer.from('12345') }),
      /limite permitido/u
    );
  } finally {
    fixture.cleanup();
  }
});

test('armazenamento desativado não cria diretórios nem grava arquivos', async () => {
  const root = path.join(os.tmpdir(), 'tico-playlist-disabled-' + Date.now());
  fs.rmSync(root, { recursive: true, force: true });
  const storage = createPlaylistAudioStorage({ root, enabled: false });

  assert.equal(await storage.saveAudio({ audioBuffer: Buffer.from('audio') }), null);
  assert.equal(await storage.getAudio('a'.repeat(64)), null);
  assert.equal(await storage.hasAudio('a'.repeat(64)), false);
  assert.equal(await storage.removeAudio('a'.repeat(64)), false);
  assert.equal(fs.existsSync(root), false);
});

test('remove somente o arquivo indicado e trata remoção repetida como operação idempotente', async () => {
  const fixture = createFixture();
  try {
    const saved = await fixture.storage.saveAudio({
      sourceId: 'youtube-track-to-remove',
      audioBuffer: Buffer.from('remove-me'),
    });

    assert.equal(await fixture.storage.removeAudio(saved.assetId), true);
    assert.equal(await fixture.storage.removeAudio(saved.assetId), false);
    assert.equal(await fixture.storage.getAudio(saved.assetId), null);
  } finally {
    fixture.cleanup();
  }
});

test('o tamanho máximo padrão continua abaixo do limite de mídia do WhatsApp', () => {
  assert.equal(DEFAULT_MAX_AUDIO_BYTES, 64 * 1024 * 1024);
});
