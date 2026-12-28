'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const messages = require('../../../src/services/tico-messages');
const { assertLarguraEstrutural } = require('../../helpers/cabecalho-cartao');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');

test('preserves compact ornamented prefix headers without adding a second frame', async () => {
  const samples = [
    [
      '\u250F\u2509\u2509\u2509\u2509\u2509\u22C6\uFF61\u{1F311}\u00B0\u2726\u{1F311}\uFF61\u22C6\u2509\u2509\u2509\u2509\u2509\u2513',
      '\u250B \u2705 *PREFIXO ATUALIZADO!*',
      '\u2517\u2509\u2509\u2509\u2509\u2509\u22C6\uFF61\u{1F311}\u00B0\u2726\u{1F311}\uFF61\u22C6\u2509\u2509\u2509\u2509\u2509\u251B',
      'Novo prefixo: *1*',
      'Exemplo: *1menu*',
      'Os prefixos padrao continuam disponiveis como alternativa.'
    ].join('\n'),
    [
      '\u250F\u2509\u2509\u2509\u2509\u2509\u22C6\uFF61\u{1F311}\u00B0\u23ED\u2726\u23ED\u00B0\u{1F311}\uFF61\u22C6\u2509\u2509\u2509\u2509\u2509\u2513',
      '\u250B \u{1F524} *PREFIXO DO GRUPO*',
      '\u2517\u2509\u2509\u2509\u2509\u2509\u22C6\uFF61\u{1F311}\u00B0\u23ED\u2726\u23ED\u00B0\u{1F311}\uFF61\u22C6\u2509\u2509\u2509\u2509\u2509\u251B',
      'Prefixo atual: *1*',
      'Para alterar: *1prefixo <numero ou simbolo>*'
    ].join('\n')
  ];

  const sent = [];
  const sock = {
    async sendMessage(...args) {
      sent.push(args);
      return { sent: true };
    }
  };

  for (const text of samples) {
    assert.equal(messages.formatarSaidaTico(text), text);
    await messages.enviarMensagemTico(sock, 'group@g.us', { text });
    assert.equal(sent.at(-1)[1].text, text);
  }
});


test('formats every prefix command response with side borders and the bottom separator', () => {
  const cases = [
    ['🔤 *PREFIXO DO GRUPO*', [
      'Prefixo atual: *1*',
      '',
      'Para alterar: *1prefixo <número ou símbolo>*',
      'Use exatamente um número ou símbolo, sem letras, espaços ou caracteres repetidos.',
    ]],
    ['✅ *PREFIXO ATUALIZADO!*', [
      'Novo prefixo: *3*',
      'Exemplo: *3menu*',
      'Os prefixos padrão continuam disponíveis como alternativa.',
    ]],
    ['⚠️ *PREFIXO INVÁLIDO*', [
      'Informe exatamente um único número ou símbolo.',
      'Letras, espaços e mais de um caractere não são permitidos.',
    ]],
    ['⛔ *ACESSO RESTRITO*', [
      'Apenas administradores do grupo podem alterar o prefixo.',
    ]],
    ['⚠️ *USO EM GRUPO*', [
      'O prefixo só pode ser configurado dentro de um grupo.',
    ]],
    ['❌ *FALHA AO ATUALIZAR*', [
      'Não consegui salvar o novo prefixo agora.',
      'Tenta novamente em instantes.',
    ]],
  ];

  for (const [title, body] of cases) {
    const output = messages.formatarMensagemPrefixo(title, body);
    const lines = output.split(/\r?\n/u);

    assert.match(lines[0], /^┏┉{3,}.+┓$/u);
    assert.equal(lines[1], '┋ ' + title);
    assert.match(lines[2], /^┗┉{3,}.+┛$/u);
    assert.ok(lines.slice(3).every(line => line.startsWith('┋')));
    assert.equal(lines.at(-1), '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    const enviado = messages.formatarSaidaTico(output);
    const linhasEnvio = enviado.split(/\r?\n/u);
    const inferior = linhasEnvio.findIndex(linha => linha.startsWith('┗'));
    assertLarguraEstrutural([...linhasEnvio.slice(0, inferior + 1), linhasEnvio.at(-1)]);
    assert.equal(juntarContinuacoesVisuais(linhasEnvio.slice(1, inferior).join('\n')).replace(/\*/gu, ''), ('┋ ' + title).replace(/\*/gu, ''));
    assert.deepEqual(linhasEnvio.slice(inferior + 1, -1), lines.slice(3, -1));
    assert.equal(messages.formatarSaidaTico(enviado), enviado);
  }
});
