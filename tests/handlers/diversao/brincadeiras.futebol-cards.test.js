'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const stringWidth = require('string-width');
const {
  handleFalta,
  handleBaterFalta,
  handleWorldCupGroups,
  handleWorldCupKnockout,
} = require('../../../src/handlers/diversao/brincadeiras');

const GROUP = '120363000000000000@g.us';
const TARGET = '5511999999999@s.whatsapp.net';

function makeHarness() {
  const sent = [];
  const sock = {
    async sendMessage(jid, payload, options) {
      sent.push({ jid, payload, options });
      return {};
    },
    getName() {
      return 'Defensor';
    },
  };
  return { sock, sent };
}

function assertCabecalho(texto, titulo) {
  const linhas = texto.split(/\r?\n/u);
  const linhaTitulo = `┋✦ ${titulo} ✦`;
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  const molduraBase = `┏┉${ornamento}┉┓`;
  const extensao = Math.ceil(Math.max(0, stringWidth(linhaTitulo) - stringWidth(molduraBase)) / 2);
  const margem = '┉'.repeat(1 + extensao);

  assert.equal(linhas[0], `┏${margem}${ornamento}${margem}┓`);
  assert.equal(linhas[1], linhaTitulo);
  assert.equal(linhas[2], `┗${margem}${ornamento}${margem}┛`);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
}

test('/falta apresenta o cartão amarelo no cabeçalho oficial', async () => {
  const h = makeHarness();
  await handleFalta(h.sock, { key: { remoteJid: GROUP } }, {}, GROUP);

  assert.equal(h.sent.length, 1);
  assertCabecalho(h.sent[0].payload.text, '🟨 CARTÃO AMARELO');
  assert.match(juntarContinuacoesVisuais(h.sent[0].payload.text), /Infração identificada/u);
  assert.match(juntarContinuacoesVisuais(h.sent[0].payload.text), /Decisão do árbitro/u);
});

test('/baterfalta orienta a marcar a barreira com o cabeçalho oficial', async () => {
  const h = makeHarness();
  await handleBaterFalta(
    h.sock,
    { key: { remoteJid: GROUP } },
    { extendedTextMessage: { contextInfo: { mentionedJid: [] } } },
    GROUP,
    'Cobrador',
    {}
  );

  assert.equal(h.sent.length, 1);
  assertCabecalho(h.sent[0].payload.text, '⚠️ MARQUE QUEM ESTÁ NA BARREIRA');
  assert.match(juntarContinuacoesVisuais(h.sent[0].payload.text), /!baterfalta @fulano/u);
});

test('/baterfalta preserva a menção e usa o cartão oficial no resultado', async t => {
  const h = makeHarness();
  const originalRandom = Math.random;
  Math.random = () => 0;
  t.after(() => { Math.random = originalRandom; });

  await handleBaterFalta(
    h.sock,
    { key: { remoteJid: GROUP } },
    { extendedTextMessage: { contextInfo: { mentionedJid: [TARGET] } } },
    GROUP,
    'Cobrador',
    {}
  );

  assert.equal(h.sent.length, 1);
  assertCabecalho(h.sent[0].payload.text, '⚽ COBRANÇA DE FALTA');
  assert.match(juntarContinuacoesVisuais(h.sent[0].payload.text), /Cobrador/u);
  assert.match(juntarContinuacoesVisuais(h.sent[0].payload.text), /Defensor/u);
  assert.deepEqual(h.sent[0].payload.mentions, [TARGET]);
});

test('/worldcup grupos formata a classificação dos grupos no padrão oficial', async t => {
  const h = makeHarness();
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    json: async () => ({
      standings: [{
        group: 'GROUP_A',
        table: [{
          position: 1,
          team: { name: 'Seleção Exemplo' },
          goalsFor: 3,
          goalsAgainst: 1,
          playedGames: 1,
          won: 1,
          draw: 0,
          lost: 0,
          points: 3,
        }],
      }],
    }),
  });
  t.after(() => { global.fetch = originalFetch; });

  await handleWorldCupGroups(h.sock, { key: { remoteJid: GROUP } }, GROUP);

  assert.equal(h.sent.length, 2);
  const resposta = h.sent.at(-1).payload.text;
  assertCabecalho(resposta, '⚽ COPA DO MUNDO 2026');
  assert.match(juntarContinuacoesVisuais(resposta), /GRUPO A/u);
  assert.match(juntarContinuacoesVisuais(resposta), /Seleção Exemplo/u);
});

test('/worldcup mata-mata informa a fase sem jogos com o cabeçalho oficial', async t => {
  const h = makeHarness();
  const originalFetch = global.fetch;
  global.fetch = async () => ({ json: async () => ({ matches: [] }) });
  t.after(() => { global.fetch = originalFetch; });

  await handleWorldCupKnockout(h.sock, { key: { remoteJid: GROUP } }, GROUP);

  assert.equal(h.sent.length, 2);
  const resposta = h.sent.at(-1).payload.text;
  assertCabecalho(resposta, '⚽ MATA-MATA AINDA NÃO INICIADO');
  assert.match(juntarContinuacoesVisuais(resposta), /fase de grupos/u);
});

test('/worldcup mata-mata apresenta partidas sob o cabeçalho oficial', async t => {
  const h = makeHarness();
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    json: async () => ({
      matches: [{
        stage: 'FINAL',
        status: 'SCHEDULED',
        utcDate: '2026-07-19T19:00:00Z',
        homeTeam: { name: 'Seleção A' },
        awayTeam: { name: 'Seleção B' },
      }],
    }),
  });
  t.after(() => { global.fetch = originalFetch; });

  await handleWorldCupKnockout(h.sock, { key: { remoteJid: GROUP } }, GROUP);

  assert.equal(h.sent.length, 2);
  const resposta = h.sent.at(-1).payload.text;
  assertCabecalho(resposta, '⚽ COPA DO MUNDO 2026 — MATA-MATA');
  assert.match(juntarContinuacoesVisuais(resposta), /FINAL/u);
  assert.match(juntarContinuacoesVisuais(resposta), /Seleção A/u);
  assert.match(juntarContinuacoesVisuais(resposta), /Seleção B/u);
});
