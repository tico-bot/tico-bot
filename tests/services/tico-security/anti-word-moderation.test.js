'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizarTextoPalavra,
  correspondePalavraProibida,
  obterViolacoesConteudo,
} = require('../../../src/services/tico-security/message-filter-moderation');

test('preserva letras repetidas e evita confundir palavras distintas', () => {
  assert.equal(normalizarTextoPalavra('carro'), 'carro');
  assert.equal(correspondePalavraProibida('Hoje estou caro', ['carro']), null);
  assert.equal(correspondePalavraProibida('A palavra carrossel', ['caro']), null);
  assert.equal(correspondePalavraProibida('Os carros chegaram', ['carro']), 'carro');
  assert.equal(correspondePalavraProibida('Hoje vi um carrrro', ['carro']), 'carro');
  assert.equal(correspondePalavraProibida('Uma disputa saudável', ['puta']), null);
  assert.equal(correspondePalavraProibida('A palavra puta aparece', ['puta']), 'puta');
});

test('continua detectando disfarces com repetição, pontuação, leetspeak e invisíveis', () => {
  for (const text of [
    'puuuuta',
    'p.u.t.a',
    'p u t a',
    'p\u200Bu\u200Bt\u200Ba',
  ]) {
    assert.equal(correspondePalavraProibida(text, ['puta']), 'puta', text);
  }

  for (const text of ['p4l4vr4o', 'pаlаvrаo', 'pαlαvrαo']) {
    assert.equal(correspondePalavraProibida(text, ['palavrao']), 'palavrao', text);
  }
});

test('reconhece plurais portugueses previsíveis sem aplicar correspondência parcial', () => {
  assert.equal(correspondePalavraProibida('Os carros chegaram', ['carro']), 'carro');
  assert.equal(correspondePalavraProibida('As mulheres chegaram', ['mulher']), 'mulher');
  assert.equal(correspondePalavraProibida('Os palavr\u00f5es foram escritos', ['palavrao']), 'palavrao');
  assert.equal(correspondePalavraProibida('Os p\u00e3es est\u00e3o prontos', ['pao']), 'pao');
  assert.equal(correspondePalavraProibida('A palavra carrossel', ['carro']), null);
  assert.equal(correspondePalavraProibida('Os carros', ['caro']), null);
});

test('não bloqueia contexto legítimo por semelhança de uma substring', () => {
  const cfg = {
    antiPalavraAtivo: true,
    antiPalavrasProibidas: ['carro'],
    antiPalavraMode: 'del',
  };

  assert.deepEqual(obterViolacoesConteudo(cfg, { conversation: 'Hoje estou caro' }), []);
  assert.deepEqual(
    obterViolacoesConteudo(cfg, { conversation: 'O carro chegou' }).map(item => item.command),
    ['antipalavra'],
  );
});
