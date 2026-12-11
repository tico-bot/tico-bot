'use strict';

// Keeps Baileys 6.7.x retry failures from becoming unhandled rejections.
// The retry is still attempted; only its rejected promise is caught and logged.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const baileysRoot = path.join(root, 'node_modules', '@whiskeysockets', 'baileys');
const file = path.join(baileysRoot, 'lib', 'Socket', 'messages-recv.js');

if (!fs.existsSync(file)) {
  console.warn('[baileys-retry-rejection-patch] Baileys not installed; skipping.');
  process.exit(0);
}

const source = fs.readFileSync(file, 'utf8');
const marker = "logger.warn({ error, messageId: node?.attrs?.id }, 'failed to retry undecryptable message');";

if (source.includes(marker)) {
  console.log('[baileys-retry-rejection-patch] Retry rejection handler already installed.');
  process.exit(0);
}

const anchor = [
  "                                logger.debug({ node }, 'connection closed, ignoring retry req');",
  '                            }',
  '                        });',
].join('\n');

const replacement = [
  "                                logger.debug({ node }, 'connection closed, ignoring retry req');",
  '                            }',
  '                        }).catch(error => {',
  '                            ' + marker,
  '                        });',
].join('\n');

const occurrences = source.split(anchor).length - 1;
if (occurrences === 0 && source.includes('attemptRetryRequest')) {
  console.log('[baileys-retry-rejection-patch] Baileys already uses a guarded retry pipeline; skipping.');
  process.exit(0);
}
if (occurrences !== 1) {
  throw new Error(
    '[baileys-retry-rejection-patch] Expected exactly one retry mutex anchor; found ' +
    occurrences
  );
}

fs.writeFileSync(file, source.replace(anchor, replacement), 'utf8');
console.log('[baileys-retry-rejection-patch] Baileys retry failures are now caught and logged.');
