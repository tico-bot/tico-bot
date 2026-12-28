'use strict';

const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const test = require('node:test');
const {
  handleFalta,
  handleBaterFalta,
  handlePpt,
  handle8ball,
  handleDado,
  handleMoeda,
} = require('../../../src/handlers/diversao/brincadeiras');
const {
  FALTAS_EXTRA,
  BATER_FALTA_EXTRA,
  PPT_EXTRA,
  OITO_BALL_EXTRA,
  DADO_EXTRA,
  MOEDA_EXTRA,
} = require('../../../src/handlers/diversao/brincadeiras-futebol-extra');

const GROUP = '120363000000000000@g.us';
const PLAYER = '5511999999999@s.whatsapp.net';
const TARGET = '5511888888888@s.whatsapp.net';

function normalizar(value) {
  return String(value).normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function contexto() {
  const mensagens = [];
  const sock = {
    getName: () => 'Alvo Teste',
    sendMessage: async (...args) => mensagens.push(args),
  };
  const msg = {
    key: { remoteJid: GROUP, participant: PLAYER },
  };
  const content = {
    extendedTextMessage: {
      contextInfo: { mentionedJid: [TARGET] },
    },
  };
  return { sock, msg, content, mensagens };
}

async function comAleatorios(valores, executar) {
  const original = Math.random;
  const fila = [...valores];
  Math.random = () => fila.length ? fila.shift() : 0;
  try {
    await executar();
  } finally {
    Math.random = original;
  }
}

function validarCartao(texto, titulo) {
  assert.ok(juntarContinuacoesVisuais(texto).includes(titulo));
  assert.match(texto, /(?:^|\n)(?:┋━+|━{24})$/u);
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /╔══════════════════════╗|🔥 Tico 🔥/);
}

test('cada comando recebeu exatamente 300 opções novas e únicas', () => {
  assert.equal(FALTAS_EXTRA.length, 300);
  for (const [key, bank] of Object.entries(BATER_FALTA_EXTRA)) {
    assert.equal(bank.length, 100, `baterfalta/${key}`);
  }
  assert.equal(Object.values(BATER_FALTA_EXTRA).flat().length, 300);
  for (const [key, bank] of Object.entries(PPT_EXTRA)) assert.equal(bank.length, 100, `ppt/${key}`);
  assert.equal(Object.values(PPT_EXTRA).flat().length, 300);
  for (const [key, bank] of Object.entries(OITO_BALL_EXTRA)) assert.equal(bank.length, 100, `8ball/${key}`);
  assert.equal(Object.values(OITO_BALL_EXTRA).flat().length, 300);
  assert.equal(DADO_EXTRA.length, 300);
  assert.equal(MOEDA_EXTRA.cara.length, 150);
  assert.equal(MOEDA_EXTRA.coroa.length, 150);
  for (const bank of [
    FALTAS_EXTRA,
    ...Object.values(BATER_FALTA_EXTRA),
    ...Object.values(PPT_EXTRA),
    ...Object.values(OITO_BALL_EXTRA),
    DADO_EXTRA,
    MOEDA_EXTRA.cara,
    MOEDA_EXTRA.coroa,
  ]) {
    assert.equal(new Set(bank.map(normalizar)).size, bank.length, 'há opções repetidas no banco');
  }
});

test('/falta sorteia a nova lista e usa cartão compacto', async () => {
  const { sock, msg, mensagens } = contexto();
  await comAleatorios([0.999999], () => handleFalta(sock, msg, '', GROUP));
  validarCartao(mensagens[0][1].text, 'CARTÃO AMARELO');
  assert.ok(juntarContinuacoesVisuais(mensagens[0][1].text).includes(FALTAS_EXTRA.at(-1)));
});

test('/baterfalta alcança gol, trave e para fora com as novas frases e menção', async () => {
  const casos = [
    [0.1, 'gol', 'GOL!'],
    [0.5, 'trave', 'NA TRAVE!'],
    [0.9, 'fora', 'PRA FORA!'],
  ];
  for (const [sorteio, tipo, titulo] of casos) {
    const { sock, msg, content, mensagens } = contexto();
    await comAleatorios([sorteio, 0.999999], () =>
      handleBaterFalta(sock, msg, content, GROUP, 'Cobrador Teste', {})
    );
    validarCartao(mensagens[0][1].text, 'COBRANÇA DE FALTA');
    assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), new RegExp(titulo));
    assert.ok(juntarContinuacoesVisuais(mensagens[0][1].text).includes(BATER_FALTA_EXTRA[tipo].at(-1)
      .replaceAll('{cobrador}', 'Cobrador Teste')
      .replaceAll('{alvo}', 'Alvo Teste')));
    assert.deepEqual(mensagens[0][1].mentions, [TARGET]);
  }
});

test('/ppt mantém as regras e usa as novas reações por resultado', async () => {
  const { sock, msg, mensagens } = contexto();
  await comAleatorios([0.999999, 0.999999], () =>
    handlePpt(sock, msg, GROUP, 'pedra')
  );
  validarCartao(mensagens[0][1].text, 'PEDRA, PAPEL E TESOURA');
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /Sua escolha:\* 🪨 PEDRA/);
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /Escolha do Tico:\* ✂️ TESOURA/);
  assert.ok(juntarContinuacoesVisuais(mensagens[0][1].text).includes(PPT_EXTRA.vitoria.at(-1)));
});

test('/8ball usa o cabeçalho compacto, mostra a pergunta e omite a ressalva', async () => {
  const { sock, msg, mensagens } = contexto();
  await comAleatorios([0.999999], () =>
    handle8ball(sock, msg, GROUP, 'O dia vai melhorar?')
  );
  const texto = mensagens[0][1].text;
  assert.match(texto, /^┏┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┓\n┋✦ 🎱 BOLA 8 MÁGICA ✦\n┗┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┛/);
  assert.match(juntarContinuacoesVisuais(texto), /┋• ❓ \*Pergunta:\* O dia vai melhorar\?/);
  assert.match(juntarContinuacoesVisuais(texto), /┋• 🔮 \*Resposta:\*/);
  assert.ok(juntarContinuacoesVisuais(texto).includes(OITO_BALL_EXTRA.nao.at(-1)));
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /Resposta aleatória para entretenimento/);
  assert.equal(texto.split('\n').length, 6);
});

test('/dado preserva o intervalo e adiciona comentários ao resultado', async () => {
  const { sock, msg, mensagens } = contexto();
  await comAleatorios([0.999999, 0.999999], () => handleDado(sock, msg, GROUP, '20'));
  validarCartao(mensagens[0][1].text, 'RESULTADO DO DADO');
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /Dado utilizado:\* D20/);
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /Resultado:\* 20/);
  assert.ok(juntarContinuacoesVisuais(mensagens[0][1].text).includes(DADO_EXTRA.at(-1)
    .replaceAll('{resultado}', '20').replaceAll('{lados}', '20')));
});

test('/moeda preserva 50/50 e sorteia comentários para cara e coroa', async () => {
  for (const [sorteio, tipo, rotulo] of [[0, 'cara', '🟡 Cara'], [0.999999, 'coroa', '⚪ Coroa']]) {
    const { sock, msg, mensagens } = contexto();
    await comAleatorios([sorteio, 0.999999], () => handleMoeda(sock, msg, GROUP));
    validarCartao(mensagens[0][1].text, 'CARA OU COROA');
    assert.ok(juntarContinuacoesVisuais(mensagens[0][1].text).includes(rotulo));
    assert.ok(juntarContinuacoesVisuais(mensagens[0][1].text).includes(MOEDA_EXTRA[tipo].at(-1)));
  }
});
