'use strict';

const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const { juntarContinuacoesVisuais } = require('./texto-formatado');

// Testa a identidade visual e o título completo, sem fixar o número de linhas
// internas: cabeçalhos longos precisam de quebras explícitas para smartphones.
const LIMITE = 22;
const TOPO = '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┓';
const BASE = '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┛';

function assertLarguraEstrutural(linhas) {
  for (const linha of linhas) {
    assert.ok(stringWidth(linha) <= LIMITE, 'Linha estrutural excede o limite: ' + linha);
  }
}

function assertOrnamentadoCompacto(texto, titulo, { topo = TOPO, base = BASE } = {}) {
  const linhas = texto.split(/\r?\n/u);
  const inferior = linhas.indexOf(base, 2);
  assert.equal(linhas[0], topo);
  assert.ok(inferior >= 2, 'moldura inferior não encontrada');
  const tituloExibido = juntarContinuacoesVisuais(linhas.slice(1, inferior).join('\n'));
  assert.equal(tituloExibido, '┋✦ ' + titulo + ' ✦');
  assertLarguraEstrutural(linhas.slice(0, inferior + 1));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[inferior]));
  assert.match(linhas.at(-1), /^┋━+$/u);
  assertLarguraEstrutural([linhas.at(-1)]);
  return linhas.slice(inferior + 1);
}

function assertLinhaCompacta(texto, esperado) {
  const linhas = texto.split(/\r?\n/u);
  const ultimo = linhas.findIndex(linha => linha.endsWith(' ━┓'));
  assert.ok(ultimo >= 0, 'fecho do título não encontrado');
  const cabecalho = linhas.slice(0, ultimo + 1);
  assert.equal(juntarContinuacoesVisuais(cabecalho.join('\n')), esperado);
  assert.match(linhas[0], /^┏━ /u);
  assert.ok(cabecalho.slice(1).every(linha => /^┋  /u.test(linha)));
  assert.doesNotMatch(cabecalho.join('\n'), /𖦹|⭒|⋆/u);
  assertLarguraEstrutural(cabecalho);
  assert.match(linhas.at(-1), /^┋━+$/u);
  assertLarguraEstrutural([linhas.at(-1)]);
  assert.ok(stringWidth(linhas.at(-1)) <= Math.max(...cabecalho.map(linha => stringWidth(linha))));
  return linhas.slice(ultimo + 1);
}

function assertTituloCabecalhoContem(texto, esperado) {
  const linhas = texto.split(/\r?\n/u);
  const compacto = linhas[0].startsWith('┏━ ');
  const fim = compacto
    ? linhas.findIndex(linha => linha.endsWith(' ━┓'))
    : linhas.findIndex(linha => /^┗┉.+┛$/u.test(linha));
  assert.ok(fim >= 0, 'fim do cabeçalho não encontrado');
  assertLarguraEstrutural(linhas.slice(0, fim + 1));
  if (!compacto) {
    assert.match(linhas[0], /^┏┉+⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉*┓$/u);
    assert.equal(stringWidth(linhas[0]), stringWidth(linhas[fim]));
    assert.match(linhas[1], /^┋✦ /u);
    assert.match(linhas[fim - 1], / ✦$/u);
  }
  assert.match(juntarContinuacoesVisuais(linhas.slice(0, fim + 1).join('\n')), esperado);
  assert.match(linhas.at(-1), /^┋━+$/u);
  assertLarguraEstrutural([linhas.at(-1)]);
}

module.exports = { LIMITE, TOPO, BASE, assertLarguraEstrutural, assertOrnamentadoCompacto, assertLinhaCompacta, assertTituloCabecalhoContem };
