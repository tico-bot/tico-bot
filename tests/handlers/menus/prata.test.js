'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { handleMenuPrata, handleSistemaPrata } = require('../../../src/handlers/menus/prata');

const jid = '120363000000000000@g.us';
const msg = { key: { remoteJid: jid } };
const getPrefix = () => '!';

async function render(handler) {
  let texto = '';
  const sock = {
    sendMessage: async (_jid, payload) => {
      texto = payload?.text || '';
      return true;
    },
  };
  await handler(sock, msg, jid, getPrefix);
  assert.ok(texto.length > 0, 'o menu deve enviar uma mensagem');
  return texto;
}

test('menuprata lista os comandos de economia por secções e sem descrições ao lado', async () => {
  const texto = await render(handleMenuPrata);
  const linhas = texto.split(/\r?\n/u);

  for (const comando of [
    '!prata', '!loja', '!buy <item>', '!vender <item>',
    '!procuraremprego', '!trabalhar', '!missao', '!missao <id>',
    '!quiz', '!garimpar', '!minerar', '!explorar', '!pesquisar',
    '!pescar', '!sellpesca <item>', '!pix', '!pixmulti',
    '!pixtodos', '!banco <valor>', '!resgatar', '!emprestimo <valor>',
    '!apostar <valor>', '!slots [valor]', '!corrida [valor]',
    '!extrato', '!rankprata', '!rankgold',
  ]) {
    assert.ok(linhas.includes('┋⟡ ' + comando), 'comando ausente: ' + comando);
  }

  assert.doesNotMatch(texto, /┋⟡ .* — /u, 'as descrições não devem ficar ao lado dos comandos');
  assert.match(texto, /💼 TRABALHO & MISSÕES/u);
  assert.match(texto, /🐟 PESCA/u);
  assert.match(texto, /🏦 BANCO & CRÉDITO/u);
});

test('sistemaprata explica as formas de ganhar e usar Pratas', async () => {
  const texto = await render(handleSistemaPrata);

  for (const trecho of [
    '!trabalhar',
    '!procuraremprego',
    '!missao <id>',
    '450 Pratas',
    'três acertos no dia',
    'mais 500 Pratas',
    '!garimpar',
    '!minerar',
    '15 minutos',
    '!pescar',
    '!sellpesca <item>',
    '!vender <item>',
    '!prata',
    '!pix',
    '!banco <valor>',
    '!menuprata',
  ]) {
    assert.ok(texto.includes(trecho), 'informação ausente: ' + trecho);
  }
});

test('roteador aceita !sistemaprata e mantém os aliases antigos', () => {
  const router = fs.readFileSync(path.resolve(__dirname, '../../../src/router.js'), 'utf8');
  assert.match(
    router,
    /matchCmd\(cmdWord, 'sistemaprata'\)[\s\S]*?matchCmd\(cmdWord, 'sistemprata'\)[\s\S]*?matchCmd\(cmdWord, 'sistemgold'\)/
  );
});
