'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  MAX_TEXT_LENGTH,
  validarTextoTts,
  resolveEspeakBinary,
  resolvePowerShellBinary,
  criarArgsWindowsSapi,
  synthesizeSpeech,
  getTtsState,
} = require('../../../src/services/tico-media/tts');

test('valida texto, remove controles e aplica limite de caracteres', () => {
  assert.deepEqual(validarTextoTts('  Olá\u0000   mundo!  '), {
    ok: true,
    text: 'Olá mundo!',
  });
  assert.deepEqual(validarTextoTts('   '), { ok: false, reason: 'empty' });
  assert.deepEqual(validarTextoTts('a'.repeat(MAX_TEXT_LENGTH + 1)), {
    ok: false,
    reason: 'too_long',
  });
});

test('usa executável configurável e escolhe espeak-ng por padrão', () => {
  assert.equal(resolveEspeakBinary({ ESPEAK_NG_BIN: 'C:\\tools\\espeak-ng.exe' }), 'C:\\tools\\espeak-ng.exe');
  assert.equal(
    resolveEspeakBinary({}),
    process.platform === 'win32' ? 'espeak-ng.exe' : 'espeak-ng',
  );
});

test('prepara o PowerShell para usar a voz nativa pt-BR do Windows', () => {
  assert.equal(resolvePowerShellBinary({ POWERSHELL_BIN: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' }),
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.equal(resolvePowerShellBinary({}), 'powershell.exe');

  const args = criarArgsWindowsSapi('C:\\Temp\\tico speech.wav');
  const encoded = args[args.indexOf('-EncodedCommand') + 1];
  const script = Buffer.from(encoded, 'base64').toString('utf16le');

  assert.ok(script.includes('System.Speech'));
  assert.ok(script.includes("Culture.Name -eq 'pt-BR'"));
  assert.match(script, /SetOutputToWaveFile/);
  assert.match(script, /OpenStandardInput/);
  const outputPath = script.split("FromBase64String('")[1]?.split("')")[0];
  assert.equal(Buffer.from(outputPath, 'base64').toString('utf8'), 'C:\\Temp\\tico speech.wav');
});

test('gera buffer OGG/Opus com voz nativa pt-BR no Windows e FFmpeg', async () => {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tico-tts-windows-'));
  const calls = [];

  const fakeRun = async (binary, args, options = {}) => {
    calls.push({ binary, args, input: options.input || null });
    let outputPath;

    if (binary === 'fake-powershell') {
      const encoded = args[args.indexOf('-EncodedCommand') + 1];
      const script = Buffer.from(encoded, 'base64').toString('utf16le');
      const match = script.match(/FromBase64String\('([^']+)'\)/u);
      assert.ok(match, 'o script deve receber o caminho do WAV em Base64');
      outputPath = Buffer.from(match[1], 'base64').toString('utf8');
    } else {
      outputPath = args[args.length - 1];
    }

    await fs.promises.writeFile(outputPath, binary === 'fake-ffmpeg'
      ? Buffer.from('OggS-Opus')
      : Buffer.from('RIFF-WAVE'));
  };

  try {
    const buffer = await synthesizeSpeech('Olá, Windows!', {
      tmpDir,
      platform: 'win32',
      powershellBinary: 'fake-powershell',
      ffmpegBinary: 'fake-ffmpeg',
      runProcess: fakeRun,
    });

    assert.equal(buffer.toString(), 'OggS-Opus');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].binary, 'fake-powershell');
    assert.equal(calls[0].input, 'Olá, Windows!');
    assert.equal(calls[1].binary, 'fake-ffmpeg');
    assert.ok(calls[1].args.includes('libopus'));
    assert.ok(calls[1].args.includes('ogg'));
    assert.equal(getTtsState().activeJobs, 0);
    assert.deepEqual(await fs.promises.readdir(tmpDir), []);
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
});

test('gera buffer OGG/Opus com eSpeak NG e FFmpeg e remove os temporários', async () => {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tico-tts-test-'));
  const calls = [];

  const fakeRun = async (binary, args, options = {}) => {
    calls.push({ binary, args, input: options.input || null });
    const outputPath = binary === 'fake-espeak'
      ? args[args.indexOf('-w') + 1]
      : args[args.length - 1];
    await fs.promises.writeFile(outputPath, binary === 'fake-espeak' ? Buffer.from('RIFF-WAVE') : Buffer.from('OggS-Opus'));
  };

  try {
    const buffer = await synthesizeSpeech('Olá, mundo!', {
      tmpDir,
      espeakBinary: 'fake-espeak',
      ffmpegBinary: 'fake-ffmpeg',
      runProcess: fakeRun,
    });

    assert.equal(buffer.toString(), 'OggS-Opus');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].input, 'Olá, mundo!');
    assert.ok(calls[0].args.includes('--stdin'));
    assert.ok(calls[1].args.includes('libopus'));
    assert.ok(calls[1].args.includes('ogg'));
    assert.equal(getTtsState().activeJobs, 0);
    assert.deepEqual(await fs.promises.readdir(tmpDir), []);
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
});

test('rejeita texto vazio ou acima do limite sem iniciar processos', async () => {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tico-tts-invalid-'));
  let calls = 0;

  try {
    await assert.rejects(
      synthesizeSpeech('', {
        tmpDir,
        runProcess: async () => { calls++; },
      }),
      error => error.code === 'TTS_TEXT_EMPTY',
    );
    await assert.rejects(
      synthesizeSpeech('x'.repeat(MAX_TEXT_LENGTH + 1), {
        tmpDir,
        runProcess: async () => { calls++; },
      }),
      error => error.code === 'TTS_TEXT_TOO_LONG',
    );
    assert.equal(calls, 0);
    assert.deepEqual(await fs.promises.readdir(tmpDir), []);
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
});
