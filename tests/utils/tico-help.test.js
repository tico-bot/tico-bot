'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../helpers/texto-formatado');
const { prefixoDoComando, criarAjudaTico } = require('../../src/utils/tico-help');

test('prefixoDoComando preserva o prefixo efetivamente usado', () => {
  assert.equal(prefixoDoComando('/permlink', 'permlink'), '/');
  assert.equal(prefixoDoComando('.avisar texto', 'avisar'), '.');
  assert.equal(prefixoDoComando('#setregras texto', 'setregras'), '#');
  assert.equal(prefixoDoComando('!ban', 'ban'), '!');
  assert.equal(prefixoDoComando('!outro', 'ban'), '!');
});

test('criarAjudaTico monta o cartão de ajuda com exemplos e comandos relacionados', () => {
  const texto = criarAjudaTico({
    comando: 'avisar',
    prefixo: '/',
    titulo: 'PUBLICAR UM AVISO',
    descricao: 'Envie uma mensagem para o grupo.',
    formato: '<mensagem>',
    exemplos: ['Reunião hoje às 20h'],
    observacoes: ['O aviso menciona os participantes.'],
    relacionados: ['/todos <mensagem>'],
  });

  assert.match(juntarContinuacoesVisuais(texto), /🔥 Tico 🔥/);
  assert.match(juntarContinuacoesVisuais(texto), /PUBLICAR UM AVISO/);
  assert.match(juntarContinuacoesVisuais(texto), /\/avisar <mensagem>/);
  assert.match(juntarContinuacoesVisuais(texto), /\/avisar Reunião hoje às 20h/);
  assert.match(juntarContinuacoesVisuais(texto), /O aviso menciona os participantes/);
  assert.match(juntarContinuacoesVisuais(texto), /\/todos <mensagem>/);
  assert.ok(texto.includes('\n'));
  assert.ok(!texto.includes('\\n'));
});

test('criarAjudaTico aceita exemplos que já incluem o comando e prefixo', () => {
  const texto = criarAjudaTico({
    comando: 'permlink',
    prefixo: '.',
    exemplos: ['.permlink youtube.com'],
  });
  assert.equal((texto.match(/\.permlink youtube\.com/g) || []).length, 1);
});

test('ajuda de relacionamento usa cartão oficial com molduras alinhadas', () => {
  const stringWidth = require('string-width');
  const texto = criarAjudaTico({
    comando: 'casar',
    prefixo: '/',
    titulo: 'PEDIR ALGUÉM EM CASAMENTO',
    descricao: 'Faça um pedido de casamento a alguém do grupo. A pessoa poderá aceitar ou recusar.',
    formato: '@pessoa',
    exemplos: ['@fulano'],
    observacoes: ['Marque a pessoa que receberá o pedido.'],
    relacionados: ['/euaceito', '/eurecuso'],
    usarCartaoOficial: true,
  });

  const linhas = texto.split(/\r?\n/u);
  assert.ok(linhas[0].startsWith('┏'));
  assert.equal(linhas[1], '┋✦ 📘 PEDIR ALGUÉM EM CASAMENTO ✦');
  assert.ok(linhas[2].startsWith('┗'));
  assert.ok(stringWidth(linhas[0]) >= stringWidth(linhas[1]));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.ok(juntarContinuacoesVisuais(texto).includes('┋⟡ /casar @pessoa'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('┋⟡ /casar @fulano'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('/euaceito'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('/eurecuso'));
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /╔════════|🔥 Tico 🔥/u);
});
