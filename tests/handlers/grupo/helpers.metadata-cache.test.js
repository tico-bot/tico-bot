'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getGroupMetadataCached,
  invalidateGroupMetadataCached,
  clearGroupMetadataCache,
} = require('../../../src/handlers/grupo/helpers');

const GROUP = '120363099999999999@g.us';

test('shares concurrent metadata reads and invalidates after participant changes', async () => {
  clearGroupMetadataCache();
  let calls = 0;
  let release;
  const sock = {
    groupMetadata() {
      calls += 1;
      const revision = calls;
      return new Promise(resolve => {
        release = () => resolve({ id: GROUP, revision, participants: [] });
      });
    },
  };

  const first = getGroupMetadataCached(sock, GROUP);
  const second = getGroupMetadataCached(sock, GROUP);
  await Promise.resolve();
  release();

  const [one, two] = await Promise.all([first, second]);
  assert.equal(one, two);
  assert.equal(calls, 1);

  invalidateGroupMetadataCached(GROUP);
  const fresh = await getGroupMetadataCached({
    async groupMetadata() {
      calls += 1;
      return { id: GROUP, revision: calls, participants: [] };
    },
  }, GROUP);

  assert.equal(fresh.revision, 2);
  assert.equal(calls, 2);
  clearGroupMetadataCache();
});
