'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const TicoPlaylist = require('../../src/models/media/TicoPlaylist');
const { TICO_PLAYLIST } = require('../../src/config/tico-playlist');

const track = (assetId = 'a'.repeat(64)) => ({
  assetId,
  title: 'Faixa de teste',
  artist: 'Artista de teste',
});

test('define identidade composta por instância e usuário', () => {
  const indexes = TicoPlaylist.schema.indexes();
  assert.ok(indexes.some(([fields, options]) =>
    fields.instanceId === 1 && fields.userJid === 1 && options.unique === true
  ));
});

test('aceita uma playlist com até 20 músicas', async () => {
  const playlist = new TicoPlaylist({
    instanceId: 'comunidade-abc',
    userJid: '5511999999999@s.whatsapp.net',
    tracks: Array.from({ length: TICO_PLAYLIST.maxTracksPerUser }, (_, index) =>
      track(index.toString(16).padStart(64, '0'))
    ),
  });

  await assert.doesNotReject(playlist.validate());
});

test('rejeita uma playlist com mais de 20 músicas', async () => {
  const playlist = new TicoPlaylist({
    instanceId: 'comunidade-abc',
    userJid: '5511999999999@s.whatsapp.net',
    tracks: Array.from({ length: 21 }, (_, index) =>
      track(index.toString(16).padStart(64, '0'))
    ),
  });

  await assert.rejects(playlist.validate(), /no máximo 20 músicas/u);
});

test('rejeita faixas duplicadas dentro da mesma playlist', async () => {
  const playlist = new TicoPlaylist({
    instanceId: 'comunidade-abc',
    userJid: '5511999999999@s.whatsapp.net',
    tracks: [track('b'.repeat(64)), track('b'.repeat(64))],
  });

  await assert.rejects(playlist.validate(), /duas vezes/u);
});
