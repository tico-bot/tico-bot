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
  assert.equal(excluded.length, 3);
  assert.ok(excluded.some(item=>item.variable==='TICO_CREATURES_STANDALONE_TEST_URI'));
});

test('runner inclui as integrações explicitamente configuradas, sem tocar outras bases', () => {
  const { tests, excluded } = collectTestFiles(root, {
    TICO_CREATURES_TEST_MONGO_URI: 'mongodb://127.0.0.1:27181/tico_creatures_it_runner?replicaSet=tico_creatures_it_rs',
    TICO_CREATURES_STANDALONE_TEST_URI:'mongodb://127.0.0.1:27182/tico_creatures_it_lote7_standalone_runner',
    TICO_FAMILIA_TEST_MONGO_URI: 'mongodb://127.0.0.1:27018/tico_familia_it_runner',
  });
  assert.ok(tests.includes('tests/integration/tico-creatures/mongodb.integration.test.js'));
  assert.ok(tests.includes('tests/integration/tico-familia/mongodb.integration.test.js'));
  assert.ok(tests.includes('tests/integration/tico-creatures/comercio-standalone.integration.test.js'));
  assert.equal(excluded.length, 0);
});

test('integração standalone só entra quando sua própria URI foi configurada',()=>{const {tests,excluded}=collectTestFiles(root,{TICO_CREATURES_STANDALONE_TEST_URI:'mongodb://127.0.0.1:27182/tico_creatures_it_lote7_standalone_runner'});assert.ok(tests.includes('tests/integration/tico-creatures/comercio-standalone.integration.test.js'));assert.equal(tests.includes('tests/integration/tico-creatures/mongodb.integration.test.js'),false);assert.equal(excluded.length,2);});
