'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  obterMensagemRespondida,
  obterIdMensagemEnvio,
  responder,
} = require('../../../src/handlers/trabalho/helpers');

test('só identifica mensagem citada que foi enviada pelo próprio Tico', () => {
  const msg = {
    message: {
      extendedTextMessage: {
        contextInfo: { fromMe: true, stanzaId: 'TICO-MSG-123' },
      },
    },
  };
  assert.equal(obterMensagemRespondida(msg), 'TICO-MSG-123');
  assert.equal(obterMensagemRespondida({
    message: { extendedTextMessage: { contextInfo: { fromMe: false, stanzaId: 'OUTRA' } } },
  }), null);
  assert.equal(obterMensagemRespondida({
    message: { extendedTextMessage: { contextInfo: { stanzaId: 'SEM-FROM-ME' } } },
  }), null);
  assert.equal(obterMensagemRespondida({ message: {} }), null);
});

test('extrai o identificador retornado pelo envio e trata respostas sem key', () => {
  assert.equal(obterIdMensagemEnvio({ key: { id: 'ABC123' } }), 'ABC123');
  assert.equal(obterIdMensagemEnvio({ message: { key: { id: 'DEF456' } } }), 'DEF456');
  assert.equal(obterIdMensagemEnvio({ key: { id: '  ' } }), null);
  assert.equal(obterIdMensagemEnvio(null), null);
});

test('permite compactar apenas o cabeçalho de uma resposta específica do CLT', async () => {
  let enviado;
  const sock = {
    async sendMessage(jid, payload) {
      enviado = { jid, payload };
      return { key: { id: 'MSG-CLT' } };
    },
  };

  await responder(sock, { key: { id: 'ORIGEM' } }, '120363000000000000@g.us',
    'Empregos disponíveis', [
      'Lista de oportunidades e informações sobre as vagas disponíveis no catálogo do Tico CLT. '.repeat(4),
    ], {
      cabecalho: '💼 *EMPREGOS*',
    });

  const linhas = enviado.payload.text.split(/\r?\n/u);
  assert.match(enviado.payload.text, /Lista de oportunidades/u);
  assert.equal(linhas[1], '┋✦ 💼 EMPREGOS ✦');
  assert.match(linhas[0], /^┏┉+⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉+┓$/u);
  assert.doesNotMatch(linhas.slice(0, 3).join(' '), /TICO CLT|DISPONÍVEIS/u);
  assert.ok(linhas[0].length < 55, 'a moldura do título compacto continua longa');
});


test('compacta os títulos e as molduras de todas as respostas do CLT', async () => {
  const casos = [
    ['Benefícios e 13.º salário', '💼 CLT · BENEFÍCIOS'],
    ['Registro de ponto', '💼 CLT · PONTO'],
    ['Propostas recebidas', '💼 CLT · PROPOSTAS'],
    ['Cargos até o nível 10', '💼 CLT · CARGOS · NÍVEL 10'],
    ['Funcionários de Mercado Exemplo', '💼 CLT · EQUIPE'],
  ];

  for (const [titulo, esperado] of casos) {
    let enviado;
    const sock = {
      async sendMessage(jid, payload) {
        enviado = payload;
        return { key: { id: 'MSG-CLT' } };
      },
    };

    await responder(sock, null, '120363000000000000@g.us', titulo, [
      'Conteúdo suficientemente extenso para que a resposta seja apresentada como um cartão compacto do sistema de trabalho. '.repeat(3),
    ]);

    const linhas = enviado.text.split(/\r?\n/u);
    assert.equal(linhas[1], '┋✦ ' + esperado + ' ✦', 'título compacto: ' + titulo);
    assert.match(linhas[0], /^┏┉+⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉+┓$/u);
    assert.match(linhas[2], /^┗┉+⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉+┛$/u);
  }
});
