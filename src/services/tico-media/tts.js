'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_TEXT_LENGTH = 500;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_CONCURRENT_JOBS = 2;
const PROCESS_TIMEOUT_MS = 30_000;
const VOICE = 'pt-br';
const SPEED = 155;

let activeJobs = 0;

function validarTextoTts(value) {
  if (typeof value !== 'string') return { ok: false, reason: 'empty' };

  const text = value
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();

  if (!text) return { ok: false, reason: 'empty' };
  if (text.length > MAX_TEXT_LENGTH) return { ok: false, reason: 'too_long' };
  return { ok: true, text };
}

function resolveEspeakBinary(env = process.env) {
  const configured = typeof env.ESPEAK_NG_BIN === 'string' ? env.ESPEAK_NG_BIN.trim() : '';
  return configured || (process.platform === 'win32' ? 'espeak-ng.exe' : 'espeak-ng');
}

function resolvePowerShellBinary(env = process.env) {
  const configured = typeof env.POWERSHELL_BIN === 'string' ? env.POWERSHELL_BIN.trim() : '';
  return configured || 'powershell.exe';
}

function criarArgsWindowsSapi(wavPath) {
  const outputPathBase64 = Buffer.from(wavPath, 'utf8').toString('base64');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'try {',
    '  Add-Type -AssemblyName System.Speech',
    "  $outputPath = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('" + outputPathBase64 + "'))",
    '  $reader = [System.IO.StreamReader]::new([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)',
    '  $texto = $reader.ReadToEnd()',
    "  if ([string]::IsNullOrWhiteSpace($texto)) { throw 'O texto para síntese está vazio.' }",
    '  $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    '  try {',
    "    $voice = $synth.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -eq 'pt-BR' } | Select-Object -First 1",
    "    if ($null -eq $voice) { throw 'Nenhuma voz pt-BR está instalada no Windows.' }",
    '    $synth.SelectVoice($voice.VoiceInfo.Name)',
    '    $synth.SetOutputToWaveFile($outputPath)',
    '    $synth.Speak($texto)',
    '  } finally {',
    '    $synth.SetOutputToNull()',
    '    $synth.Dispose()',
    '  }',
    '  exit 0',
    '} catch {',
    '  [Console]::Error.WriteLine($_.Exception.Message)',
    '  exit 1',
    '}',
  ].join('\n');

  return [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
  ];
}

function resolveFfmpegBinary({ env = process.env, existsSync = fs.existsSync } = {}) {
  const configured = typeof env.FFMPEG_BIN === 'string' ? env.FFMPEG_BIN.trim() : '';
  if (configured) return configured;

  for (const moduleName of ['ffmpeg-static', '@ffmpeg-installer/ffmpeg']) {
    try {
      const resolved = require(moduleName);
      const candidate = typeof resolved === 'string' ? resolved : resolved?.path;
      if (candidate && existsSync(candidate)) return candidate;
    } catch {}
  }

  const candidates = process.platform === 'win32'
    ? ['C:\\ffmpeg\\bin\\ffmpeg.exe', 'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe']
    : ['/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'];
  return candidates.find(candidate => existsSync(candidate) && candidate) || 'ffmpeg';
}

function runProcess(binary, args, {
  input = null,
  timeoutMs = PROCESS_TIMEOUT_MS,
  spawnImpl = spawn,
} = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let stderr = '';
    let timer;

    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };

    let child;
    try {
      child = spawnImpl(binary, args, {
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'pipe'],
      });
    } catch (error) {
      finish(error);
      return;
    }

    child.stderr?.on('data', chunk => {
      if (stderr.length < 4096) stderr += chunk.toString().slice(0, 4096 - stderr.length);
    });
    child.stdin?.on('error', () => {});

    timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      const error = new Error('O processamento de voz excedeu o tempo limite.');
      error.code = 'TTS_TIMEOUT';
      finish(error);
    }, timeoutMs);
    timer.unref?.();

    child.once('error', error => {
      if (error?.code === 'ENOENT') {
        const missing = new Error('Executável não encontrado: ' + binary);
        missing.code = 'TTS_BINARY_NOT_FOUND';
        finish(missing);
        return;
      }
      finish(error);
    });
    child.once('close', code => {
      if (code === 0) {
        finish();
        return;
      }
      const error = new Error(
        'O processo de áudio terminou com código ' + code +
        (stderr.trim() ? ': ' + stderr.trim().slice(0, 500) : '.')
      );
      error.code = 'TTS_PROCESS_FAILED';
      finish(error);
    });

    if (input !== null && child.stdin) child.stdin.end(input, 'utf8');
    else child.stdin?.end();
  });
}

async function synthesizeSpeech(value, options = {}) {
  const validation = validarTextoTts(value);
  if (!validation.ok) {
    const error = new Error(validation.reason === 'too_long'
      ? 'O texto excede o limite de ' + MAX_TEXT_LENGTH + ' caracteres.'
      : 'Informe um texto para transformar em áudio.');
    error.code = validation.reason === 'too_long' ? 'TTS_TEXT_TOO_LONG' : 'TTS_TEXT_EMPTY';
    throw error;
  }

  if (activeJobs >= MAX_CONCURRENT_JOBS) {
    const error = new Error('O sintetizador está ocupado. Tente novamente em alguns segundos.');
    error.code = 'TTS_BUSY';
    throw error;
  }

  activeJobs++;
  const fileSystem = options.fs || fs;
  const tmpDir = options.tmpDir || os.tmpdir();
  const run = options.runProcess || runProcess;
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const espeakConfigurado = typeof env.ESPEAK_NG_BIN === 'string' && env.ESPEAK_NG_BIN.trim();
  const usarVozNativaWindows = platform === 'win32' && !options.espeakBinary && !espeakConfigurado;
  const espeakBinary = options.espeakBinary || resolveEspeakBinary(env);
  const powershellBinary = options.powershellBinary || resolvePowerShellBinary(env);
  const ffmpegBinary = options.ffmpegBinary || resolveFfmpegBinary({
    env,
    existsSync: options.existsSync || fs.existsSync,
  });
  const jobDir = path.join(tmpDir, 'tico-tts-' + randomUUID());
  const wavPath = path.join(jobDir, 'speech.wav');
  const oggPath = path.join(jobDir, 'speech.ogg');

  try {
    await fileSystem.promises.mkdir(jobDir, { recursive: false, mode: 0o700 });

    if (usarVozNativaWindows) {
      await run(powershellBinary, criarArgsWindowsSapi(wavPath), {
        input: validation.text,
        timeoutMs: PROCESS_TIMEOUT_MS,
        spawnImpl: options.spawnImpl,
      });
    } else {
      await run(espeakBinary, [
        '-v', VOICE,
        '-s', String(SPEED),
        '-w', wavPath,
        '--stdin',
      ], {
        input: validation.text,
        timeoutMs: PROCESS_TIMEOUT_MS,
        spawnImpl: options.spawnImpl,
      });
    }

    const wavStat = await fileSystem.promises.stat(wavPath);
    if (!wavStat.size || wavStat.size > MAX_OUTPUT_BYTES) {
      throw new Error('O sintetizador gerou um áudio WAV inválido ou muito grande.');
    }

    await run(ffmpegBinary, [
      '-hide_banner',
      '-loglevel', 'error',
      '-y',
      '-i', wavPath,
      '-vn',
      '-c:a', 'libopus',
      '-b:a', '48k',
      '-vbr', 'on',
      '-compression_level', '10',
      '-application', 'voip',
      '-ar', '48000',
      '-ac', '1',
      '-f', 'ogg',
      oggPath,
    ], {
      timeoutMs: PROCESS_TIMEOUT_MS,
      spawnImpl: options.spawnImpl,
    });

    const oggStat = await fileSystem.promises.stat(oggPath);
    if (!oggStat.size || oggStat.size > MAX_OUTPUT_BYTES) {
      throw new Error('A conversão gerou um áudio OGG inválido ou muito grande.');
    }

    return await fileSystem.promises.readFile(oggPath);
  } finally {
    activeJobs = Math.max(0, activeJobs - 1);
    await fileSystem.promises.rm(jobDir, { recursive: true, force: true }).catch(() => {});
  }
}

function getTtsState() {
  return {
    activeJobs,
    maxConcurrentJobs: MAX_CONCURRENT_JOBS,
    maxTextLength: MAX_TEXT_LENGTH,
  };
}

module.exports = {
  MAX_TEXT_LENGTH,
  MAX_OUTPUT_BYTES,
  MAX_CONCURRENT_JOBS,
  PROCESS_TIMEOUT_MS,
  VOICE,
  SPEED,
  validarTextoTts,
  resolveEspeakBinary,
  resolvePowerShellBinary,
  criarArgsWindowsSapi,
  resolveFfmpegBinary,
  runProcess,
  synthesizeSpeech,
  getTtsState,
};
