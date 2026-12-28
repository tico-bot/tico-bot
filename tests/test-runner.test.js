'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { collectTestFiles } = require('../src/scripts/run-tests.cjs');
const root = path.resolve(__dirname, '..');

test('runner inclui toda a suíte unitária sem exigir MongoDB de integração', () => {
  const { tests, excluded } = collectTestFiles(root, {});
  assert.ok(tests.includes('tests/test-runner.test.js'));
  assert.ok(tests.includes('functions/index.test.js'));
  assert.ok(tests.includes('tests/services/tico-security/anti-link-moderation.test.js'));
  assert.equal(tests.some(file => file.startsWith('tests/integration/')), false);
  assert.equal(excluded.length, 2);
});

test('runner inclui as integrações explicitamente configuradas, sem tocar outras bases', () => {
  const { tests, excluded } = collectTestFiles(root, {
    TICO_CREATURES_TEST_MONGO_URI: 'mongodb://127.0.0.1:27018/tico_creatures_it_runner',
    TICO_FAMILIA_TEST_MONGO_URI: 'mongodb://127.0.0.1:27018/tico_familia_it_runner',
  });
  assert.ok(tests.includes('tests/integration/tico-creatures/mongodb.integration.test.js'));
  assert.ok(tests.includes('tests/integration/tico-familia/mongodb.integration.test.js'));
  assert.equal(excluded.length, 0);
});
