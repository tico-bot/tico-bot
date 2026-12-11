'use strict';

// Ensures Baileys flushes buffered events after each offline node.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const file = path.join(
  root,
  'node_modules',
  '@whiskeysockets',
  'baileys',
  'lib',
  'Socket',
  'messages-recv.js'
);

if (!fs.existsSync(file)) {
  console.warn('[baileys-offline-buffer-patch] Baileys not installed; skipping.');
  process.exit(0);
}

const anchor = '                    await nodeProcessor(node);';
const replacement = [
  '                    ev.buffer();',
  '                    try {',
  '                        await nodeProcessor(node);',
  '                    }',
  '                    catch (error) {',
  "                        onUnexpectedError(error, 'processing offline node');",
  '                    }',
  '                    finally {',
  '                        ev.flush();',
  '                    }',
].join('\n');

let source = fs.readFileSync(file, 'utf8');

// Baileys 7.x already buffers and flushes each offline node in its processor.
if (source.includes('ev.buffer();') && source.includes('ev.flush();') && source.includes('finally {')) {
  console.log('[baileys-offline-buffer-patch] Baileys already flushes offline events safely; skipping.');
  process.exit(0);
}

if (source.includes(replacement)) {
  console.log('[baileys-offline-buffer-patch] Offline event buffer flush already installed.');
  process.exit(0);
}

const occurrences = source.split(anchor).length - 1;
if (occurrences !== 1) {
  throw new Error(
    '[baileys-offline-buffer-patch] Expected exactly one offline processor anchor; found ' +
    occurrences
  );
}

source = source.replace(anchor, replacement);
fs.writeFileSync(file, source, 'utf8');
console.log('[baileys-offline-buffer-patch] Offline event buffer flush installed.');
