'use strict';

const fs = require('fs');
const path = require('path');
const { isVipGroupActive } = require('../../tico-vip');

const { MAX_EXTERNAL_RESPONSE_HEADER_SIZE } = require('./rede');
const { log } = require('./log');
const { enqueueYoutubeRequest } = require('./fila');
const { isYouTubeTarget } = require('./plataformas');

let _cachedYtDlpPath = null;

let _cachedFfmpegPath = null;

function getFfmpegPath() {
  if (_cachedFfmpegPath && fs.existsSync(_cachedFfmpegPath)) return _cachedFfmpegPath;

  try {
    const p = require('ffmpeg-static');
    if (p && fs.existsSync(p)) { _cachedFfmpegPath = p; return p; }
  } catch {}

  const candidates = process.platform === 'win32'
    ? ['C:\\ffmpeg\\bin\\ffmpeg.exe', 'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe']
    : ['/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'];

  for (const c of candidates) {
    if (fs.existsSync(c)) { _cachedFfmpegPath = c; return c; }
  }
  return 'ffmpeg';
}

function getFfprobePath() {
  try {
    const s = require('ffprobe-static');
    if (s?.path && fs.existsSync(s.path)) return s.path;
  } catch {}
  const candidates = process.platform === 'win32'
    ? [path.resolve(__dirname, '../../../../node_modules/ffprobe-static/bin/win32/x64/ffprobe.exe')]
    : ['/usr/local/bin/ffprobe', '/usr/bin/ffprobe'];
  for (const c of candidates) { if (fs.existsSync(c)) return c; }
  return 'ffprobe';
}

function getYtDlpRuntimePaths() {
  const projectRoot = path.resolve(__dirname, '..', '..', '..', '..');
  const runtimeRoot = path.join(projectRoot, '.yt-dlp-runtime');
  return {
    pluginRoot: path.join(runtimeRoot, 'python'),
    providerServer: path.join(runtimeRoot, 'bgutil-ytdlp-pot-provider', 'server'),
  };
}

let _warnedMissingYoutubePotProvider = false;

function getYtDlpYouTubeArgs() {
  const args = ['--remote-components', 'ejs:github'];
  const { pluginRoot, providerServer } = getYtDlpRuntimePaths();
  const pluginFile = path.join(pluginRoot, 'yt_dlp_plugins', 'extractor', 'getpot_bgutil_script.py');
  const providerScript = path.join(providerServer, 'build', 'generate_once.js');

  if (fs.existsSync(pluginFile) && fs.existsSync(providerScript)) {
    args.push('--plugin-dirs', pluginRoot);
    args.push('--extractor-args', 'youtubepot-bgutilscript:server_home=' + providerServer);
    args.push('--extractor-args', 'youtube:player-client=mweb');
  } else if (!_warnedMissingYoutubePotProvider) {
    _warnedMissingYoutubePotProvider = true;
    log.warn('[yt-dlp] Provedor PO Token do YouTube não instalado; execute o build para habilitá-lo.');
  }

  const userAgent = process.env.YOUTUBE_USER_AGENT?.trim();
  if (userAgent && userAgent.length <= 1024) args.push('--user-agent', userAgent);
  return args;
}

function getYtDlpFfmpegLocation() {
  if (process.platform === 'win32') {
    const ffmpegPath = getFfmpegPath();
    return ffmpegPath && ffmpegPath !== 'ffmpeg' ? path.dirname(ffmpegPath) : null;
  }

  const { execSync } = require('child_process');
  const resolveBinary = (configured, command) => {
    if (configured && configured !== command && fs.existsSync(configured)) return configured;
    try {
      const located = execSync('which ' + command, { timeout: 3000 }).toString().trim().split('\n')[0];
      return located && fs.existsSync(located) ? located : null;
    } catch {
      return null;
    }
  };

  const ffmpegPath = resolveBinary(getFfmpegPath(), 'ffmpeg');
  const ffprobePath = resolveBinary(getFfprobePath(), 'ffprobe');
  if (!ffmpegPath) return null;
  if (ffprobePath && path.dirname(ffmpegPath) === path.dirname(ffprobePath)) return path.dirname(ffmpegPath);

  // ffmpeg-static e ffprobe-static são instalados em diretórios diferentes.
  // yt-dlp precisa encontrar os dois no local informado por --ffmpeg-location.
  const binDir = path.join(require('os').tmpdir(), 'tico-ytdlp-bin');
  try {
    fs.mkdirSync(binDir, { recursive: true });
    for (const [name, target] of [['ffmpeg', ffmpegPath], ['ffprobe', ffprobePath]]) {
      if (!target) continue;
      const linkPath = path.join(binDir, name);
      try {
        if (fs.existsSync(linkPath) && fs.realpathSync(linkPath) === fs.realpathSync(target)) continue;
      } catch {}
      try { fs.unlinkSync(linkPath); } catch {}
      fs.symlinkSync(target, linkPath);
    }
    return binDir;
  } catch (error) {
    log.warn('[yt-dlp] Não foi possível preparar ffmpeg/ffprobe juntos:', error.message);
    return path.dirname(ffmpegPath);
  }
}

function getYtDlpArgs() {
  const args = [];
  const ffmpegLocation = getYtDlpFfmpegLocation();
  if (ffmpegLocation) args.push('--ffmpeg-location', ffmpegLocation);
  try {
    const { execSync } = require('child_process');
    const cmd = process.platform === 'win32' ? 'where node' : 'which node';
    const nodeExe = execSync(cmd, { timeout: 3000 }).toString().trim().split('\n')[0].trim();
    if (nodeExe) args.push('--js-runtimes', 'node:' + nodeExe);
  } catch {}
  return args;
}

// Auto-download do binário yt-dlp no Linux/Render se não encontrado
async function ensureYtDlpBinary() {
  const tmpPath = '/tmp/yt-dlp';
  if (fs.existsSync(tmpPath)) {
    try {
      const { execSync } = require('child_process');
      execSync(`${tmpPath} --version`, { timeout: 5000 });
      return tmpPath;
    } catch {
      try { fs.unlinkSync(tmpPath); } catch {}
    }
  }

  log.info('yt-dlp não encontrado — baixando binário do GitHub...');
  try {
    // O endpoint "releases/latest/download" redireciona para um asset versionado.
    // fetch segue redirects automaticamente; https.get não seguia e retornava 302.
    const response = await fetch(
      'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp',
      { redirect: 'follow', signal: AbortSignal.timeout(60000) }
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 1024 * 1024) throw new Error('O arquivo baixado parece incompleto.');
    fs.writeFileSync(tmpPath, bytes, { mode: 0o755 });
    fs.chmodSync(tmpPath, 0o755);
    log.info('✅ yt-dlp baixado em', tmpPath);
    return tmpPath;
  } catch (e) {
    log.warn('Não foi possível baixar yt-dlp:', e.message);
    return null;
  }
}

async function getYtDlpPath() {
  // Valida cache com --version para evitar binário corrompido
  if (_cachedYtDlpPath) {
    try {
      const { execSync } = require('child_process');
      execSync(`"${_cachedYtDlpPath}" --version`, { timeout: 5000 });
      return _cachedYtDlpPath;
    } catch {
      _cachedYtDlpPath = null;
    }
  }

  // Raiz do projeto — este arquivo mora em src/handlers/utilidade/, então
  // são 3 níveis acima até a raiz (D:\Project\Whatsapp ou equivalente em
  // produção). O antigo '../yt-dlp.exe' subia só 1 nível e nunca alcançava
  // esse local, era a causa do "não encontrei a música" mesmo com o
  // binário funcionando manualmente.
  const projectRoot = path.resolve(__dirname, '..', '..', '..', '..');

  // Prioriza a instalação Python isolada preparada no build do Render;
  // ela carrega o plugin PO Token no mesmo ambiente do yt-dlp.
  if (process.platform !== 'win32') {
    const bundledYtDlp = path.join(projectRoot, '.yt-dlp-runtime', 'bin', 'yt-dlp');
    if (fs.existsSync(bundledYtDlp)) {
      try {
        const { execSync } = require('child_process');
        execSync('"' + bundledYtDlp + '" --version', { timeout: 10000 });
        _cachedYtDlpPath = bundledYtDlp;
        return bundledYtDlp;
      } catch (e) {
        log.warn('[yt-dlp] Runtime Python isolado falhou na validação:', e.message);
      }
    }
  }

  // 1) which / where
  try {
    const { execSync } = require('child_process');
    const cmd = process.platform === 'win32' ? 'where yt-dlp' : 'which yt-dlp';
    const p = execSync(cmd, { timeout: 3000 }).toString().trim().split('\n')[0].trim();
    if (p) { _cachedYtDlpPath = p; return p; }
  } catch {}

  // 2) Caminhos candidatos por plataforma
  const candidates = process.platform === 'win32' ? [
    // Raiz do projeto primeiro — é onde o binário standalone normalmente
    // fica (o mesmo que "npm start" já usa como cwd), então também tenta
    // via process.cwd() como reforço, caso o projeto seja movido depois.
    path.join(projectRoot, 'yt-dlp.exe'),
    path.join(process.cwd(), 'yt-dlp.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python312', 'Scripts', 'yt-dlp.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python311', 'Scripts', 'yt-dlp.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python310', 'Scripts', 'yt-dlp.exe'),
    'C:\\Python312\\Scripts\\yt-dlp.exe',
  ] : [
    path.join(process.env.HOME || '', '.local', 'bin', 'yt-dlp'),
    path.join(process.env.HOME || '', '.local', 'bin', 'yt-dlp3'),
    '/usr/local/bin/yt-dlp',
    '/usr/bin/yt-dlp',
    '/home/user/.venv/bin/yt-dlp',
    '/opt/render/.venv/bin/yt-dlp',
    path.join(projectRoot, 'yt-dlp'),
    '/tmp/yt-dlp',
  ];

  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) {
        const { execSync } = require('child_process');
        execSync(`"${c}" --version`, { timeout: 5000 });
        _cachedYtDlpPath = c;
        return c;
      }
    } catch {}
  }

  // 3) Busca com `find` no Linux
  if (process.platform !== 'win32') {
    try {
      const { execSync } = require('child_process');
      const found = execSync('find /usr /opt /home /tmp -name "yt-dlp" -type f 2>/dev/null | head -1', { timeout: 5000 })
        .toString().trim();
      if (found) {
        execSync(`"${found}" --version`, { timeout: 5000 });
        _cachedYtDlpPath = found;
        return found;
      }
    } catch {}
  }

  // 4) python -m yt_dlp como fallback no Linux
  if (process.platform !== 'win32') {
    try {
      const { execSync } = require('child_process');
      execSync('python3 -m yt_dlp --version', { timeout: 5000 });
      const wrapper = '/tmp/yt-dlp-wrapper.sh';
      fs.writeFileSync(wrapper, '#!/bin/sh\nexec python3 -m yt_dlp "$@"\n');
      fs.chmodSync(wrapper, 0o755);
      _cachedYtDlpPath = wrapper;
      return wrapper;
    } catch {}
  }

  // 5) Auto-download .exe no Windows
  if (process.platform === 'win32') {
    const dlPath = path.join(projectRoot, 'yt-dlp.exe');
    if (!fs.existsSync(dlPath)) {
      log.info('yt-dlp não encontrado. Baixando automaticamente...');
      try {
        await new Promise((resolve, reject) => {
          const file = fs.createWriteStream(dlPath);
          require('https').get('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe', { maxHeaderSize: MAX_EXTERNAL_RESPONSE_HEADER_SIZE }, (res) => {
            if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
            res.pipe(file);
            file.on('finish', () => file.close(resolve));
          }).on('error', (err) => { try { fs.unlinkSync(dlPath); } catch {} reject(err); });
        });
        log.info('✅ yt-dlp.exe baixado em', dlPath);
      } catch (e) {
        log.warn('Não foi possível baixar yt-dlp.exe:', e.message);
      }
    }
    if (fs.existsSync(dlPath)) { _cachedYtDlpPath = dlPath; return dlPath; }
  }

  // 6) Auto-download binário Linux (Render)
  if (process.platform !== 'win32') {
    const downloaded = await ensureYtDlpBinary();
    if (downloaded) { _cachedYtDlpPath = downloaded; return downloaded; }
  }

  log.error('yt-dlp não está disponível: instalação, PATH e download automático falharam.');
  return null;
}

async function ytDlp(ytdlp, args, timeout = 120000, options = {}) {
  if (!ytdlp) {
    log.warn('yt-dlp err: executável não encontrado; verifique o log de build do Render e a instalação do yt-dlp.');
    return Promise.resolve({ ok: false, stdout: '', stderr: 'yt-dlp executable not found' });
  }
  const { execFile } = require('child_process');
  const commandArgs = args.some(isYouTubeTarget)
    ? [...getYtDlpYouTubeArgs(), ...args]
    : args;

  const execute = () => new Promise((resolve) => {
    execFile(ytdlp, commandArgs, { timeout, maxBuffer: 1024 * 1024 * 50 }, (err, stdout, stderr) => {
      const output = typeof stdout === 'string' ? stdout : '';
      const errors = typeof stderr === 'string' ? stderr : '';
      if (err) {
        const diagnostic = errors.trim() || output.trim() || err.message || 'yt-dlp encerrou sem informar a causa.';
        const exitInfo = [
          err.code !== undefined ? 'code=' + err.code : null,
          err.signal ? 'signal=' + err.signal : null,
          err.killed ? 'killed=true' : null,
        ].filter(Boolean).join(' ');
        log.warn('[yt-dlp] Falha', exitInfo, diagnostic.slice(-1800));
        resolve({
          ok: false,
          stdout: output,
          stderr: errors.trim() || diagnostic,
          errorCode: err.code ?? null,
          signal: err.signal ?? null,
          killed: Boolean(err.killed),
        });
      } else {
        resolve({ ok: true, stdout: output, stderr: '' });
      }
    });
  });

  const isYoutubeRequest = commandArgs.some(isYouTubeTarget);
  if (!isYoutubeRequest) return execute();

  // A assinatura VIP coloca o pedido à frente dos pedidos Básicos que ainda
  // aguardam na fila. A tarefa em andamento e os limites do YouTube não mudam.
  const isVip = options.priority === 'vip' ||
    (options.priority !== 'normal' && options.groupId
      ? await isVipGroupActive(options.groupId)
      : false);
  return enqueueYoutubeRequest(execute, { priority: isVip ? 'vip' : 'normal' });
}

function ffmpeg(bin, args, timeout = 120000) {
  const { execFile } = require('child_process');
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 1024 * 1024 * 50 }, (err, _stdout, stderr) => {
      if (err) {
        log.warn('ffmpeg err:', stderr?.slice(-400) || err.message);
        resolve(false);
      } else {
        resolve(true);
      }
    });
  });
}

module.exports = {
  getFfmpegPath,
  getFfprobePath,
  getYtDlpYouTubeArgs,
  getYtDlpFfmpegLocation,
  getYtDlpArgs,
  getYtDlpPath,
  ytDlp,
  ffmpeg,
};
