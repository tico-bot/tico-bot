'use strict';

const fs = require('fs');
const path = require('path');
const { localMediaCache } = require('../../../services/tico-media/local-cache');

const { log } = require('./log');

function tmpPath(id, suffix) {
  const dir = path.join(require('os').tmpdir(), 'piroquinhas-tmp');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${id}${suffix}`);
}

function playTmpPath(id, suffix) {
  return localMediaCache.getTempPath(`${id}${suffix}`) || tmpPath(id, suffix);
}

function safeDel(...paths) {
  for (const p of paths) { try { if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch {} }
}

// ─── Limpeza de arquivos temporários órfãos ────────────────────────────────────
function limparTmpAntigos(maxIdadeMs = 10 * 60 * 1000) {
  try {
    const dirs = [path.join(require('os').tmpdir(), 'piroquinhas-tmp')];
    if (localMediaCache.enabled) dirs.push(localMediaCache.paths.temp);

    const agora = Date.now();
    let removidos = 0;

    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        const fp = path.join(dir, f);
        try {
          const stat = fs.statSync(fp);
          if (stat.isFile() && (agora - stat.mtimeMs) > maxIdadeMs) {
            fs.unlinkSync(fp);
            removidos++;
          }
        } catch {}
      }
    }

    if (removidos > 0) log.info(`🧹 Limpeza tmp: ${removidos} arquivo(s) removido(s).`);
  } catch (e) {
    log.error('[limparTmpAntigos] Erro:', e.message);
  }
}

module.exports = { tmpPath, playTmpPath, safeDel, limparTmpAntigos };
