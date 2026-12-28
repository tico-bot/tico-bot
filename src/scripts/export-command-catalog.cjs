'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { serializePublicCommandCatalog } = require('../services/tico-commands/public-catalog');

const args = process.argv.slice(2);
const content = serializePublicCommandCatalog();
if (args.length === 0) process.stdout.write(content);
else if (args.length === 2 && args[0] === '--write') {
  const destination = path.resolve(args[1]);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, content, 'utf8');
  console.log('Snapshot de comandos atualizado.');
} else if (args.length === 2 && args[0] === '--check') {
  try {
    if (fs.readFileSync(path.resolve(args[1]), 'utf8').replace(/\r\n/g, '\n') !== content) {
      throw new Error('Snapshot de comandos desatualizado.');
    }
    console.log('Snapshot de comandos sincronizado.');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
} else {
  console.error('Uso: node src/scripts/export-command-catalog.cjs [--write caminho | --check caminho]');
  process.exitCode = 1;
}
