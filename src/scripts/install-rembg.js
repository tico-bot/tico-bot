'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const RUNTIME_ROOT = path.join(PROJECT_ROOT, '.background-removal-runtime');
const MODULES_ROOT = path.join(RUNTIME_ROOT, 'python');
const CONFIG_PATH = path.join(RUNTIME_ROOT, 'runtime.json');
const REMBG_VERSION = '2.0.88';
const REMBG_REQUIREMENT = `rembg[cpu]==${REMBG_VERSION}`;

const pythonCandidates = process.platform === 'win32'
  ? [
      ...(process.env.PYTHON ? [{ command: process.env.PYTHON, args: [] }] : []),
      { command: 'py', args: ['-3.14'] },
      { command: 'py', args: ['-3.13'] },
      { command: 'python', args: [] },
      { command: 'python3', args: [] },
    ]
  : [
      ...(process.env.PYTHON ? [{ command: process.env.PYTHON, args: [] }] : []),
      { command: 'python3', args: [] },
      { command: 'python', args: [] },
    ];

function runPython(candidate, args, options = {}) {
  return execFileSync(candidate.command, [...candidate.args, ...args], {
    cwd: PROJECT_ROOT,
    encoding: options.encoding === undefined ? 'utf8' : options.encoding,
    stdio: options.stdio || 'pipe',
    timeout: options.timeout || 600_000,
    env: options.env || process.env,
    windowsHide: true,
  });
}

function findPython() {
  for (const candidate of pythonCandidates) {
    try {
      const raw = runPython(candidate, [
        '-c',
        'import json, sys; print(json.dumps({"executable": sys.executable, "version": list(sys.version_info[:3])}))',
      ]);
      const details = JSON.parse(raw.trim());
      const [major, minor] = details.version;
      if (major !== 3 || minor < 11 || minor > 14 || !details.executable) continue;
      return {
        pythonPath: details.executable,
        pythonVersion: details.version.join('.'),
      };
    } catch {}
  }
  return null;
}

function validateExistingRuntime(python, modulePath) {
  try {
    const env = {
      ...process.env,
      PYTHONPATH: [modulePath, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
    };
    const result = runPython({ command: python, args: [] }, [
      '-c',
      'import importlib.metadata, onnxruntime, rembg; print(importlib.metadata.version("rembg"))',
    ], { env, timeout: 120_000 });
    return result.trim() === REMBG_VERSION;
  } catch {
    return false;
  }
}

function writeRuntimeConfig(python) {
  const config = {
    version: REMBG_VERSION,
    pythonPath: python.pythonPath,
    pythonVersion: python.pythonVersion,
    modulePath: MODULES_ROOT,
    model: 'u2netp',
  };
  const tempConfig = CONFIG_PATH + '.tmp-' + process.pid;
  fs.writeFileSync(tempConfig, JSON.stringify(config, null, 2) + '\n', 'utf8');
  fs.rmSync(CONFIG_PATH, { force: true });
  fs.renameSync(tempConfig, CONFIG_PATH);
}

async function main() {
  const python = findPython();
  if (!python) {
    const message = 'Python 3.11–3.14 não encontrado; não foi possível preparar o removedor de fundo.';
    if (process.env.RENDER === 'true') throw new Error(message);
    console.warn('[sfundo] ' + message + ' O comando ficará indisponível até instalar Python.');
    return;
  }

  fs.mkdirSync(RUNTIME_ROOT, { recursive: true });
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const existing = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      if (existing?.version === REMBG_VERSION && existing.pythonPath === python.pythonPath &&
          fs.existsSync(existing.modulePath) &&
          validateExistingRuntime(python.pythonPath, existing.modulePath)) {
        console.log('[sfundo] ✅ rembg ' + REMBG_VERSION + ' já está instalado (' + python.pythonVersion + ').');
        return;
      }
    } catch {}
  }

  if (fs.existsSync(MODULES_ROOT) && validateExistingRuntime(python.pythonPath, MODULES_ROOT)) {
    writeRuntimeConfig(python);
    console.log('[sfundo] ✅ rembg ' + REMBG_VERSION + ' existente validado (' + python.pythonVersion + ').');
    return;
  }

  fs.rmSync(MODULES_ROOT, { recursive: true, force: true });
  fs.mkdirSync(MODULES_ROOT, { recursive: true });
  console.log('[sfundo] Instalando rembg ' + REMBG_VERSION + ' com ONNX Runtime CPU usando Python ' + python.pythonVersion + '...');

  runPython({ command: python.pythonPath, args: [] }, [
    '-m', 'pip', 'install',
    '--disable-pip-version-check',
    '--no-warn-script-location',
    '--no-cache-dir',
    '--upgrade',
    '--target', MODULES_ROOT,
    REMBG_REQUIREMENT,
  ], { stdio: 'inherit', timeout: 900_000 });

  if (!validateExistingRuntime(python.pythonPath, MODULES_ROOT)) {
    throw new Error('O runtime rembg foi instalado, mas não passou na validação de importação.');
  }

  writeRuntimeConfig(python);

  console.log('[sfundo] ✅ rembg ' + REMBG_VERSION + ' e ONNX Runtime CPU instalados e validados.');
  console.log('[sfundo] O modelo leve u2netp será baixado automaticamente na primeira remoção.');
}

main().catch(error => {
  console.error('[sfundo] ❌ Falha ao instalar o removedor de fundo:', error.message);
  process.exitCode = 1;
});
