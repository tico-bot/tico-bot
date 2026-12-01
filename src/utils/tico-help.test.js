'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { prefixoDoComando, criarAjudaTico } = require('./tico-help');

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

  assert.match(texto, /🔥 Tico 🔥/);
  assert.match(texto, /PUBLICAR UM AVISO/);
  assert.match(texto, /\/avisar <mensagem>/);
  assert.match(texto, /\/avisar Reunião hoje às 20h/);
  assert.match(texto, /O aviso menciona os participantes/);
  assert.match(texto, /\/todos <mensagem>/);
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
