'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const INTEGRATION_ENV = new Map([
  ['tests/integration/tico-creatures/mongodb.integration.test.js', 'TICO_CREATURES_TEST_MONGO_URI'],
  ['tests/integration/tico-creatures/comercio-standalone.integration.test.js','TICO_CREATURES_STANDALONE_TEST_URI'],
  ['tests/integration/tico-familia/mongodb.integration.test.js', 'TICO_FAMILIA_TEST_MONGO_URI'],
]);

function collectTestFiles(root, env = process.env) {
  const tests = [];
  const excluded = [];
  for (const entry of fs.readdirSync(path.join(root, 'tests'), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.test.js')) continue;
    const file = path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
    if (file.startsWith('tests/integration/')) {
      const variable = INTEGRATION_ENV.get(file);
      if (!variable || !env[variable]?.trim()) {
        excluded.push({ file, variable });
        continue;
      }
    }
    tests.push(file);
  }
  tests.push('functions/index.test.js');
  return { tests: tests.sort(), excluded: excluded.sort((a, b) => a.file.localeCompare(b.file)) };
}

function run() {
  const root = path.resolve(__dirname, '../..');
  const { tests, excluded } = collectTestFiles(root);
  for (const { file, variable } of excluded) {
    console.info('[Testes] Integração separada: ' + file + (variable ? ' (configure ' + variable + ' para executá-la).' : ' (execute explicitamente em ambiente isolado).'));
  }
  const result = spawnSync(process.execPath, [
    '--test', '--test-force-exit', '--test-timeout=120000', ...process.argv.slice(2), ...tests,
  ], { cwd: root, stdio: 'inherit' });
  if (result.error) {
    console.error('[Testes] Não foi possível iniciar o runner:', result.error.message);
  }
  process.exitCode = result.status ?? 1;
}

if (require.main === module) run();
module.exports = { collectTestFiles };
