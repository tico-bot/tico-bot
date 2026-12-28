'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { serializePublicCommercialCatalog } = require('../services/tico-billing/public-catalog');

const args = process.argv.slice(2);
const content = serializePublicCommercialCatalog();

if (args.length === 0) {
  process.stdout.write(content);
} else if (args.length === 2 && args[0] === '--write') {
  const destination = path.resolve(args[1]);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, content, 'utf8');
  console.log('Snapshot comercial atualizado.');
} else if (args.length === 2 && args[0] === '--check') {
  const destination = path.resolve(args[1]);
  try {
    const actual = fs.readFileSync(destination, 'utf8').replace(/\r\n/g, '\n');
    if (actual !== content) throw new Error('Snapshot comercial desatualizado.');
    console.log('Snapshot comercial sincronizado.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  console.error('Uso: node src/scripts/export-commercial-plans.cjs [--write caminho | --check caminho]');
  process.exitCode = 1;
}
