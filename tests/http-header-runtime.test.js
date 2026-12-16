'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const packageRoot = path.resolve(__dirname, '..');
const packageJson = require(path.join(packageRoot, 'package.json'));
const renderYaml = fs.readFileSync(path.join(packageRoot, 'render.yaml'), 'utf8');

test('todos os comandos de execução do bot definem o limite global de cabeçalhos', () => {
  const expectedFlag = '--max-http-header-size=65536';
  for (const scriptName of ['start', 'dev', 'build']) {
    assert.ok(
      packageJson.scripts[scriptName].includes(expectedFlag),
      'script ' + scriptName + ' precisa definir ' + expectedFlag
    );
  }
  assert.match(renderYaml, /startCommand:\s*node --max-http-header-size=65536 src\/bot\.js/u);
});

test('Axios e fetch aceitam cabeçalhos acima de 16 KB com a configuração de produção', () => {
  const childScript = [
    "const http = require('node:http');",
    "const axios = require('axios');",
    "const largeHeader = 'x'.repeat(20 * 1024);",
    "const server = http.createServer((_request, response) => {",
    "  response.writeHead(200, { 'x-large-test': largeHeader });",
    "  response.end('ok');",
    "});",
    "server.listen(0, '127.0.0.1', async () => {",
    "  const url = 'http://127.0.0.1:' + server.address().port;",
    "  try {",
    "    const [axiosResponse, fetchResponse] = await Promise.all([",
    "      axios.get(url, { maxRedirects: 0 }),",
    "      fetch(url),",
    "    ]);",
    "    if (axiosResponse.headers['x-large-test'] !== largeHeader) throw new Error('Axios truncou o cabeçalho');",
    "    if (fetchResponse.headers.get('x-large-test') !== largeHeader) throw new Error('fetch truncou o cabeçalho');",
    "    console.log('Axios e fetch aceitaram 20 KB de cabeçalho.');",
    "  } catch (error) {",
    "    console.error(error);",
    "    process.exitCode = 1;",
    "  } finally {",
    "    server.close();",
    "  }",
    "});",
  ].join('\n');

  const output = execFileSync(
    process.execPath,
    ['--max-http-header-size=65536', '-e', childScript],
    { cwd: packageRoot, encoding: 'utf8', timeout: 10_000 }
  );
  assert.match(output, /Axios e fetch aceitaram 20 KB de cabeçalho/u);
});
