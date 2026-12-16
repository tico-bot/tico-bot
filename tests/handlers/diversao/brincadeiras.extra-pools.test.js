'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  FOFOCAS_EXTRA,
  PODRE_EXTRA,
  FRANGO_EXTRA,
  FORTUNAS_EXTRA,
  SORTE_EXTRA,
  MIMICAS_EXTRA,
  PREVISOES_EXTRA,
  SEGREDOS_EXTRA,
} = require('../../../src/handlers/diversao/brincadeiras-extra');
const { ANIMAIS_EXTRA } = require('../../../src/handlers/diversao/brincadeiras-animais-extra');
const { handleMiniGame } = require('../../../src/handlers/diversao/brincadeiras');

function normalizar(texto) {
  return String(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function verificarUnicos(nome, itens, extrair = item => item) {
  const normalizados = itens.map(item => normalizar(extrair(item)));
  assert.equal(new Set(normalizados).size, itens.length, `${nome} contém opções repetidas`);
}

test('cada comando recebeu exatamente 300 opções adicionais', () => {
  assert.equal(FOFOCAS_EXTRA.length, 300);
  assert.equal(PODRE_EXTRA.length, 300);
  assert.equal(FRANGO_EXTRA.flat().length, 300);
  assert.equal(FORTUNAS_EXTRA.length, 300);
  assert.equal(SORTE_EXTRA.alta.length + SORTE_EXTRA.media.length + SORTE_EXTRA.baixa.length, 300);
  assert.equal(MIMICAS_EXTRA.length, 300);
  assert.equal(ANIMAIS_EXTRA.length, 300);
  assert.equal(PREVISOES_EXTRA.length, 300);
  assert.equal(SEGREDOS_EXTRA.length, 300);
});

test('os bancos extras não possuem opções duplicadas', () => {
  verificarUnicos('fofoca', FOFOCAS_EXTRA);
  verificarUnicos('podre', PODRE_EXTRA);
  verificarUnicos('frango', FRANGO_EXTRA.flat());
  verificarUnicos('fortuna', FORTUNAS_EXTRA, item => item.texto);
  verificarUnicos('sorte', [...SORTE_EXTRA.alta, ...SORTE_EXTRA.media, ...SORTE_EXTRA.baixa]);
  verificarUnicos('mímica', MIMICAS_EXTRA);
  verificarUnicos('animal', ANIMAIS_EXTRA, item => item[0]);
  verificarUnicos('pistas de animais', ANIMAIS_EXTRA, item => item[1]);
  verificarUnicos('previsão', PREVISOES_EXTRA);
  verificarUnicos('segredo', SEGREDOS_EXTRA);
});

test('frango tem 50 frases novas em cada uma das seis faixas', () => {
  assert.equal(FRANGO_EXTRA.length, 6);
  for (const faixa of FRANGO_EXTRA) assert.equal(faixa.length, 50);
  assert.ok(FRANGO_EXTRA.flat().every(frase => frase.includes('{nome}')));
});

test('os bancos personalizados preservam o marcador do nome', () => {
  assert.ok(FOFOCAS_EXTRA.every(frase => frase.includes('{nome}')));
  assert.ok(PODRE_EXTRA.every(frase => frase.includes('{nome}')));
  assert.ok(FORTUNAS_EXTRA.every(item => item.texto.includes('{nome}') && item.emoji));
});

test('os três níveis de sorte possuem cem interpretações cada', () => {
  assert.equal(SORTE_EXTRA.alta.length, 100);
  assert.equal(SORTE_EXTRA.media.length, 100);
  assert.equal(SORTE_EXTRA.baixa.length, 100);
});

test('os novos mini-jogos sorteiam as opções adicionadas', async () => {
  const msg = { key: { remoteJid: 'grupo@g.us', participant: 'pessoa@s.whatsapp.net' } };
  const casos = [
    ['sorte', SORTE_EXTRA.alta.at(-1)],
    ['mimica', MIMICAS_EXTRA.at(-1)],
    ['animal', ANIMAIS_EXTRA.at(-1)[1]],
    ['previsao', PREVISOES_EXTRA.at(-1)],
    ['segredo', SEGREDOS_EXTRA.at(-1)],
  ];

  for (const [chave, esperado] of casos) {
    const enviadas = [];
    const sock = { sendMessage: async (...args) => enviadas.push(args) };
    const aleatorioOriginal = Math.random;
    Math.random = () => 0.999999;

    try {
      await handleMiniGame(sock, msg, 'grupo@g.us', chave, 'Jogador');
    } finally {
      Math.random = aleatorioOriginal;
    }

    assert.equal(enviadas.length, 1, `o mini-jogo ${chave} não enviou mensagem`);
    assert.ok(enviadas[0][1].text.includes(esperado), `o mini-jogo ${chave} não alcançou o banco novo`);
  }
});


test('mini-jogos usam cartões compactos sem repetir o cabeçalho de marca', async () => {
  const msg = { key: { remoteJid: 'grupo@g.us', participant: 'pessoa@s.whatsapp.net' } };
  for (const chave of ['sorte', 'mimica', 'animal', 'previsao', 'segredo']) {
    const enviadas = [];
    const sock = { sendMessage: async (...args) => enviadas.push(args) };
    await handleMiniGame(sock, msg, 'grupo@g.us', chave, 'Jogador');

    const texto = enviadas[0][1].text;
    assert.doesNotMatch(texto, /╔══════════════════════╗|🔥 Tico 🔥|╚══════════════════════╝/, `${chave} repetiu o cabeçalho desnecessariamente`);
    assert.match(texto, /━━━━━━━━━━━━━━━━━━━━━━━━/);
    assert.ok(texto.endsWith('━━━━━━━━━━━━━━━━━━━━━━━━'), `${chave} não fecha o cartão`);
  }
});
