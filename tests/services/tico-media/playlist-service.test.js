'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const test = require('node:test');
const { createPlaylistAudioStorage } = require('../../../src/services/tico-media/playlist-storage');
const {
  createTicoPlaylistService,
  getDefaultSubscriptionLookup,
  COMMUNITY_SUBSCRIPTIONS_COLLECTION,
} = require('../../../src/services/tico-vip-comunidade/playlist');

function createMemoryModel() {
  const records = new Map();
  const keyFor = filter => filter.instanceId + '|' + filter.userJid;
  const clone = value => value ? structuredClone(value) : null;

  return {
    records,
    async findOne(filter) {
      return clone(records.get(keyFor(filter)));
    },
    async findOneAndUpdate(filter, update, options = {}) {
      const key = keyFor(filter);
      let current = records.get(key);
      const isNew = !current;
      if (!current && !options.upsert) return null;
      if (current) {
        const assetId = update.$push?.tracks?.assetId;
        if (current.tracks.some(track => track.assetId === assetId) ||
            current.tracks.length >= 20) return null;
      } else {
        current = {
          instanceId: filter.instanceId,
          userJid: filter.userJid,
          tracks: [],
        };
      }

      current = clone(current);
      if (update.$push?.tracks) current.tracks.push({
        ...update.$push.tracks,
        _id: crypto.randomUUID(),
      });
      records.set(key, current);
      return clone(current);
    },
    async updateOne(filter, update) {
      const current = records.get(keyFor(filter));
      if (!current) return { matchedCount: 0, modifiedCount: 0 };
      const expectedAssetIds = filter.$expr?.$eq?.[1];
      if (Array.isArray(expectedAssetIds)) {
        const currentAssetIds = current.tracks.map(track => track.assetId);
        if (JSON.stringify(currentAssetIds) !== JSON.stringify(expectedAssetIds)) {
          return { matchedCount: 0, modifiedCount: 0 };
        }
      }
      if (update.$pull?.tracks?.assetId) {
        current.tracks = current.tracks.filter(
          track => track.assetId !== update.$pull.tracks.assetId
        );
      }
      if (update.$set && Array.isArray(update.$set.tracks)) {
        current.tracks = [];
      }
      return { matchedCount: 1, modifiedCount: 1 };
    },
  };
}

function createFixture({
  role = 'secondary',
  instanceId = 'community-abc',
  enabled = true,
  resolveCanonicalIdentity = async jid => jid,
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-playlist-service-'));
  const storage = createPlaylistAudioStorage({ root, enabled });
  const Model = createMemoryModel();
  let subscription = {
    instanceId,
    status: 'active',
    dedicatedNumber: '+5511999999999',
    expiresAt: new Date(Date.now() + 60_000),
  };
  const service = createTicoPlaylistService({
    Model,
    audioStorage: storage,
    role,
    instanceId,
    getSubscription: async () => subscription,
    resolveCanonicalIdentity,
  });
  return {
    service,
    storage,
    Model,
    setSubscription(value) { subscription = value; },
    cleanup() { fs.rmSync(root, { recursive: true, force: true }); },
  };
}

function makePending(id, title = 'Faixa ' + id) {
  return {
    audioBuffer: Buffer.from('audio-' + id),
    cacheKey: crypto.createHash('sha256').update(id).digest('hex'),
    titulo: title,
    nome: title,
    meta: {
      id,
      title,
      artist: 'Artista',
      duration: 180,
      webpage_url: 'https://www.youtube.com/watch?v=' + id,
    },
  };
}

test('consulta a assinatura na coleção compartilhada e sem prefixo por instância', async () => {
  let requestedCollection = null;
  let requestedFilter = null;
  const subscription = { instanceId: 'community-abc', status: 'active' };
  const connection = {
    readyState: 1,
    collection(name) {
      requestedCollection = name;
      return {
        async findOne(filter) {
          requestedFilter = filter;
          return subscription;
        },
      };
    },
  };

  const lookup = getDefaultSubscriptionLookup(connection);
  assert.equal(await lookup('community-abc'), subscription);
  assert.equal(requestedCollection, COMMUNITY_SUBSCRIPTIONS_COLLECTION);
  assert.deepEqual(requestedFilter, { instanceId: 'community-abc' });
  assert.equal(await getDefaultSubscriptionLookup({ readyState: 0 })('community-abc'), null);
});

test('normaliza PN e LID da mesma pessoa para a playlist canônica', async () => {
  const canonicalPn = '5511999999999@s.whatsapp.net';
  const fixture = createFixture({
    resolveCanonicalIdentity: async jid =>
      jid === '123456789@lid' ? canonicalPn : jid,
  });
  try {
    const saved = await fixture.service.saveTrack('123456789@lid', makePending('pn-lid-track'));
    const listed = await fixture.service.listPlaylist(canonicalPn);

    assert.equal(saved.status, 'SAVED');
    assert.equal(listed.count, 1);
    assert.equal(listed.tracks[0].title, 'Faixa pn-lid-track');
    assert.equal(fixture.Model.records.size, 1);
  } finally {
    fixture.cleanup();
  }
});

test('restringe o recurso às instâncias secundárias do Tico VIP Comunidade', async () => {
  const fixture = createFixture({ role: 'primary' });
  try {
    assert.deepEqual(await fixture.service.checkAvailability(), {
      available: false,
      reason: 'COMMUNITY_ONLY',
    });
    assert.equal((await fixture.service.listPlaylist('5511999999999@s.whatsapp.net')).reason, 'COMMUNITY_ONLY');
  } finally {
    fixture.cleanup();
  }
});

test('permite somente grupos vinculados à Comunidade que possui a assinatura', async () => {
  const fixture = createFixture();
  try {
    fixture.setSubscription({
      instanceId: 'community-abc',
      status: 'active',
      dedicatedNumber: '+5511999999999',
      expiresAt: new Date(Date.now() + 60_000),
      groups: [{ groupId: 'linked-group@g.us' }],
    });

    assert.equal((await fixture.service.checkAvailability('linked-group@g.us')).available, true);
    assert.equal((await fixture.service.checkAvailability('external-group@g.us')).reason, 'GROUP_NOT_LINKED');
    assert.equal((await fixture.service.listPlaylist('5511999999999@s.whatsapp.net', 'external-group@g.us')).reason, 'GROUP_NOT_LINKED');
  } finally {
    fixture.cleanup();
  }
});

test('bloqueia o recurso até que o número dedicado esteja configurado', async () => {
  const fixture = createFixture();
  try {
    fixture.setSubscription({
      instanceId: 'community-abc',
      status: 'active',
      expiresAt: new Date(Date.now() + 60_000),
      dedicatedNumber: null,
    });
    assert.equal((await fixture.service.checkAvailability()).reason, 'DEDICATED_NUMBER_NOT_CONFIGURED');
  } finally {
    fixture.cleanup();
  }
});

test('bloqueia o recurso quando o armazenamento local está desativado', async () => {
  const fixture = createFixture({ enabled: false });
  try {
    assert.equal((await fixture.service.checkAvailability()).reason, 'LOCAL_ONLY');
  } finally {
    fixture.cleanup();
  }
});

test('exige assinatura comunitária ativa, válida e correspondente à instância', async () => {
  const fixture = createFixture();
  try {
    fixture.setSubscription({
      instanceId: 'community-abc',
      status: 'expired',
      expiresAt: new Date(Date.now() + 60_000),
    });
    assert.equal((await fixture.service.checkAvailability()).reason, 'INACTIVE_SUBSCRIPTION');

    fixture.setSubscription({
      instanceId: 'another-community',
      status: 'active',
      expiresAt: new Date(Date.now() + 60_000),
    });
    assert.equal((await fixture.service.checkAvailability()).reason, 'INACTIVE_SUBSCRIPTION');
  } finally {
    fixture.cleanup();
  }
});

test('salva músicas permanentes, mantém playlists pessoais isoladas e evita duplicatas', async () => {
  const fixture = createFixture();
  try {
    const userA = '5511999999999:3@s.whatsapp.net';
    const userB = '5511888888888@s.whatsapp.net';
    const first = await fixture.service.saveTrack(userA, makePending('track-a'));
    const duplicate = await fixture.service.saveTrack(userA, makePending('track-a'));
    const otherUser = await fixture.service.saveTrack(userB, makePending('track-a'));

    assert.equal(first.status, 'SAVED');
    assert.equal(first.count, 1);
    assert.equal(duplicate.status, 'ALREADY_SAVED');
    assert.equal(otherUser.status, 'SAVED');
    assert.equal((await fixture.service.listPlaylist(userA)).count, 1);
    assert.equal((await fixture.service.listPlaylist(userB)).count, 1);
    assert.equal((await fixture.service.listPlaylist(userA)).tracks[0].title, 'Faixa track-a');
  } finally {
    fixture.cleanup();
  }
});

test('aplica o limite de 20 músicas por usuário sem afetar outras pessoas', async () => {
  const fixture = createFixture();
  try {
    const user = '5511999999999@s.whatsapp.net';
    for (let index = 0; index < 20; index++) {
      const result = await fixture.service.saveTrack(user, makePending('track-' + index));
      assert.equal(result.ok, true);
    }

    const full = await fixture.service.saveTrack(user, makePending('track-21'));
    assert.equal(full.ok, false);
    assert.equal(full.reason, 'PLAYLIST_FULL');
    assert.equal(full.count, 20);
    assert.equal((await fixture.service.listPlaylist(user)).count, 20);

    const other = await fixture.service.saveTrack('5511888888888@s.whatsapp.net', makePending('other-user-track'));
    assert.equal(other.status, 'SAVED');
  } finally {
    fixture.cleanup();
  }
});

test('reproduz uma faixa por posição e informa quando o arquivo permanente não existe', async () => {
  const fixture = createFixture();
  try {
    const user = '5511999999999@s.whatsapp.net';
    await fixture.service.saveTrack(user, makePending('track-a'));
    const selected = await fixture.service.getAudioByPosition(user, 1);
    assert.equal(selected.ok, true);
    assert.deepEqual(selected.audioBuffer, Buffer.from('audio-track-a'));

    await fixture.storage.removeAudio(selected.track.assetId);
    assert.equal((await fixture.service.getAudioByPosition(user, 1)).reason, 'AUDIO_MISSING');
  } finally {
    fixture.cleanup();
  }
});

test('não limpa uma playlist que mudou depois da confirmação', async () => {
  const fixture = createFixture();
  try {
    const user = '5511999999999@s.whatsapp.net';
    await fixture.service.saveTrack(user, makePending('track-before-confirmation'));
    const confirmationSnapshot = (await fixture.service.listPlaylist(user))
      .tracks.map(track => track.assetId);

    await fixture.service.saveTrack(user, makePending('track-added-after-confirmation'));
    const result = await fixture.service.clearPlaylist(user, null, confirmationSnapshot);

    assert.equal(result.ok, false);
    assert.equal(result.reason, 'PLAYLIST_CHANGED');
    const remaining = await fixture.service.listPlaylist(user);
    assert.equal(remaining.count, 2);
    assert.deepEqual(
      remaining.tracks.map(track => track.assetId),
      [...confirmationSnapshot, fixture.storage.resolveAssetId({
        sourceId: 'track-added-after-confirmation',
        audioBuffer: Buffer.from('audio-track-added-after-confirmation'),
      })]
    );
  } finally {
    fixture.cleanup();
  }
});

test('limpa somente a versão confirmada e preserva assets compartilhados', async () => {
  const fixture = createFixture();
  try {
    const userA = '5511999999999@s.whatsapp.net';
    const userB = '5511888888888@s.whatsapp.net';
    await fixture.service.saveTrack(userA, makePending('track-a'));
    await fixture.service.saveTrack(userA, makePending('track-b'));
    await fixture.service.saveTrack(userB, makePending('track-a'));

    const first = await fixture.service.getTrackByPosition(userA, 1);
    const removed = await fixture.service.removeTrack(userA, 1);
    assert.equal(removed.ok, true);
    assert.equal(removed.removedTrack.assetId, first.track.assetId);
    assert.equal(await fixture.storage.hasAudio(first.track.assetId), true);
    assert.equal((await fixture.service.listPlaylist(userA)).count, 1);

    const confirmedAssetIds = (await fixture.service.listPlaylist(userA))
      .tracks.map(track => track.assetId);
    const cleared = await fixture.service.clearPlaylist(userA, null, confirmedAssetIds);
    assert.equal(cleared.removedCount, 1);
    assert.equal((await fixture.service.listPlaylist(userA)).count, 0);
    assert.equal(await fixture.storage.hasAudio(first.track.assetId), true);
    assert.equal((await fixture.service.listPlaylist(userB)).count, 1);
  } finally {
    fixture.cleanup();
  }
});
