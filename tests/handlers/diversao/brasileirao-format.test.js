'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const stringWidth = require('string-width');
const { formatarClassificacaoBrasileirao } = require('../../../src/handlers/diversao/brasileirao-format');

function verificarCabecalho(texto, titulo) {
  const [superior, cabecalho, inferior] = texto.split(/\r?\n/u);
  assert.ok(superior.startsWith('┏'));
  assert.equal(cabecalho, titulo);
  assert.ok(inferior.startsWith('┗'));
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  const molduraBase = `┏┉${ornamento}┉┓`;
  const extensao = Math.ceil(Math.max(0, stringWidth(cabecalho) - stringWidth(molduraBase)) / 2);
  const margem = '┉'.repeat(1 + extensao);
  assert.equal(superior, `┏${margem}${ornamento}${margem}┓`);
  assert.equal(inferior, `┗${margem}${ornamento}${margem}┛`);
  assert.equal(stringWidth(superior), stringWidth(inferior));
  assert.equal(stringWidth(superior), stringWidth(texto.split(/\r?\n/u).at(-1)));
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /╔════════|RESPOSTA/u);
}

function criarLinha(posicao) {
  return {
    posicao,
    time: { nome: 'Clube ' + posicao },
    pontos: 60 - posicao,
    jogos: 30,
    vitorias: 18,
    empates: 6,
    derrotas: 6,
    saldo: 25 - posicao,
  };
}

test('Brasileirão Série A organiza G4, demais posições e Z4 na ordem correcta', () => {
  const tabela = Array.from({ length: 20 }, (_, indice) => criarLinha(indice + 1));
  const texto = formatarClassificacaoBrasileirao({
    divisao: 'A',
    nomeDivisao: 'Série A',
    temporada: { startDate: '2026-04-01', endDate: '2026-12-10' },
    tabela,
    consultadoEm: new Date('2026-12-09T18:00:00-04:00'),
  });

  verificarCabecalho(texto, '┋✦ 🇧🇷 BRASILEIRÃO SÉRIE A · 2026 ✦');
  assert.ok(juntarContinuacoesVisuais(texto).indexOf('G4 — VAGAS NA LIBERTADORES') < juntarContinuacoesVisuais(texto).indexOf('1 — Clube 1'));
  assert.ok(juntarContinuacoesVisuais(texto).indexOf('4 — Clube 4') < juntarContinuacoesVisuais(texto).indexOf('DEMAIS POSIÇÕES'));
  assert.ok(juntarContinuacoesVisuais(texto).indexOf('DEMAIS POSIÇÕES') < juntarContinuacoesVisuais(texto).indexOf('5 — Clube 5'));
  assert.ok(juntarContinuacoesVisuais(texto).indexOf('Z4 — ZONA DE REBAIXAMENTO') < juntarContinuacoesVisuais(texto).indexOf('17 — Clube 17'));
  assert.match(juntarContinuacoesVisuais(texto), /59 pts/u);
  assert.match(juntarContinuacoesVisuais(texto), /30 jogos · 18 vitórias · 6 empates · 6 derrotas · saldo \+24/u);
  assert.match(juntarContinuacoesVisuais(texto), /LEGENDA/u);
  assert.match(juntarContinuacoesVisuais(texto), /Consultado em/u);
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /POS\.\s+CLUBE/u);
});

test('séries com grupos mantêm cada grupo separado e não exibem zonas exclusivas da Série A', () => {
  const texto = formatarClassificacaoBrasileirao({
    divisao: 'D',
    nomeDivisao: 'Série D',
    temporada: 2026,
    tabela: [
      { ...criarLinha(1), grupo: 'Grupo A1' },
      { ...criarLinha(2), grupo: 'Grupo A1' },
      { ...criarLinha(1), grupo: 'Grupo B1' },
    ],
  });

  verificarCabecalho(texto, '┋✦ 🇧🇷 BRASILEIRÃO SÉRIE D · 2026 ✦');
  assert.match(juntarContinuacoesVisuais(texto), /GRUPO A1/u);
  assert.match(juntarContinuacoesVisuais(texto), /GRUPO B1/u);
  assert.ok(juntarContinuacoesVisuais(texto).indexOf('GRUPO A1') < juntarContinuacoesVisuais(texto).indexOf('GRUPO B1'));
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /G4|Z4|VAGAS NA LIBERTADORES|ZONA DE REBAIXAMENTO/u);
});

test('classificação inclui etapa, fonte CBF e trata campos estatísticos ausentes', () => {
  const texto = formatarClassificacaoBrasileirao({
    divisao: 'C',
    nomeDivisao: 'Série C',
    temporada: { year: 2026 },
    etapaCBF: 'Quadrangular final',
    tabela: [{ position: 1, team: 'Time Exemplo', points: 12 }],
    urlFonteCBF: 'https://www.cbf.com.br/futebol-brasileiro',
    consultadoEm: '2026-12-09T22:00:00Z',
  });

  verificarCabecalho(texto, '┋✦ 🇧🇷 BRASILEIRÃO SÉRIE C · 2026 ✦');
  assert.match(juntarContinuacoesVisuais(texto), /CLASSIFICAÇÃO — QUADRANGULAR FINAL/u);
  assert.match(juntarContinuacoesVisuais(texto), /Time Exemplo/u);
  assert.match(juntarContinuacoesVisuais(texto), /0 jogos · 0 vitórias · 0 empates · 0 derrotas · saldo 0/u);
  assert.match(juntarContinuacoesVisuais(texto), /FONTE OFICIAL/u);
  assert.match(juntarContinuacoesVisuais(texto), /https:\/\/www\.cbf\.com\.br\/futebol-brasileiro/u);
});
