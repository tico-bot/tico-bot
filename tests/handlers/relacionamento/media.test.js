'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  IMAGENS_NAMORO,
  IMAGENS_CASAMENTO_CONFIRMADO,
  IMAGENS_RECUSA_RELACIONAMENTO,
  escolherImagemAleatoria,
} = require('../../../src/handlers/relacionamento/index');

const audioImageDir = path.resolve(__dirname, '..', '..', '..', 'Audio-Image');

test('imagens novas de namoro estão disponíveis nos pedidos e nos anúncios de relacionamento', () => {
  assert.ok(IMAGENS_NAMORO.includes('imagecasal5.jpg'));
  assert.ok(IMAGENS_NAMORO.includes('imagecasal6.jpg'));

  for (const nome of IMAGENS_NAMORO) {
    assert.ok(fs.existsSync(path.join(audioImageDir, nome)), 'Imagem não encontrada: ' + nome);
  }
});

test('confirmação de casamento alterna entre as duas imagens cadastradas', () => {
  assert.deepEqual(IMAGENS_CASAMENTO_CONFIRMADO, ['casado.jpeg', 'imagemaceitarcasar.jpg']);

  for (const nome of IMAGENS_CASAMENTO_CONFIRMADO) {
    assert.ok(fs.existsSync(path.join(audioImageDir, nome)), 'Imagem não encontrada: ' + nome);
  }

  const originalRandom = Math.random;
  try {
    Math.random = () => 0;
    assert.equal(escolherImagemAleatoria(IMAGENS_CASAMENTO_CONFIRMADO), 'casado.jpeg');
    Math.random = () => 0.999;
    assert.equal(escolherImagemAleatoria(IMAGENS_CASAMENTO_CONFIRMADO), 'imagemaceitarcasar.jpg');
  } finally {
    Math.random = originalRandom;
  }
});

test('imagem nova de recusa está disponível junto da imagem anterior', () => {
  assert.ok(IMAGENS_RECUSA_RELACIONAMENTO.includes('imagemcasalrecusar1.jpg'));

  for (const nome of IMAGENS_RECUSA_RELACIONAMENTO) {
    assert.ok(fs.existsSync(path.join(audioImageDir, nome)), 'Imagem não encontrada: ' + nome);
  }
});

test('sorteio de imagem respeita os itens cadastrados', () => {
  const originalRandom = Math.random;

  try {
    Math.random = () => 0;
    assert.equal(escolherImagemAleatoria(IMAGENS_NAMORO), IMAGENS_NAMORO[0]);
    assert.equal(escolherImagemAleatoria(IMAGENS_RECUSA_RELACIONAMENTO), IMAGENS_RECUSA_RELACIONAMENTO[0]);

    Math.random = () => 0.999;
    assert.equal(escolherImagemAleatoria(IMAGENS_NAMORO), IMAGENS_NAMORO.at(-1));
    assert.equal(escolherImagemAleatoria(IMAGENS_RECUSA_RELACIONAMENTO), IMAGENS_RECUSA_RELACIONAMENTO.at(-1));
  } finally {
    Math.random = originalRandom;
  }
});
