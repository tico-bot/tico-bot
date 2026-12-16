'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  handlePodre,
  handleFrango,
  handleFortuna,
} = require('../../../src/handlers/diversao/brincadeiras');
const { handleSayFofoca } = require('../../../src/handlers/utilidade/texto-fun');

const GROUP = '120363000000000000@g.us';
const USER = '5511999999999@s.whatsapp.net';

function contexto() {
  const mensagens = [];
  const sock = {
    getName: () => 'Participante Teste',
    sendMessage: async (...args) => mensagens.push(args),
  };
  const msg = {
    key: { remoteJid: GROUP, participant: USER },
    pushName: 'Participante Teste',
  };
  return { sock, msg, mensagens };
}

function verificarCartao(texto, titulo, mostrarCabecalho = false) {
  if (mostrarCabecalho) {
    assert.ok(texto.startsWith('╔══════════════════════╗'));
    assert.match(texto, /🔥 Tico 🔥/);
  } else {
    assert.doesNotMatch(texto, /╔══════════════════════╗|🔥 Tico 🔥|╚══════════════════════╝/);
  }
  assert.ok(texto.includes(titulo), `título ausente: ${titulo}`);
  assert.ok(texto.endsWith('━━━━━━━━━━━━━━━━━━━━━━━━'));
}

test('fofoca usa o cartão padronizado e preserva o aviso de ficção', async () => {
  const { sock, msg, mensagens } = contexto();
  await handleSayFofoca(sock, msg, {}, GROUP, 'Narrador', {});

  const payload = mensagens[0][1];
  verificarCartao(payload.text, 'FOFOCA DO DIA', true);
  assert.match(payload.text, /Alvo da fofoca/);
  assert.match(payload.text, /História inventada/);
  assert.deepEqual(payload.mentions, [USER]);
});

test('podre, frango e fortuna usam o cartão sem cabeçalho de marca e preservam seus dados', async () => {
  const casos = [
    [handlePodre, 'TESTE DE PODRIDÃO', /Resultado aleatório/],
    [handleFrango, 'FRANGUÍMETRO', /Índice de franguice:/],
    [handleFortuna, 'BISCOITO DA FORTUNA', /Mensagem aleatória/],
  ];

  for (const [handler, titulo, marcador] of casos) {
    const { sock, msg, mensagens } = contexto();
    await handler(sock, msg, GROUP, 'Participante Teste', {}, {});
    const payload = mensagens[0][1];
    verificarCartao(payload.text, titulo);
    assert.match(payload.text, marcador);
    assert.deepEqual(payload.mentions, []);
  }
});
