'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleMenuPet, handleSistemaPet } = require('../../../src/handlers/menus/pet');

const GROUP = '120363000000000000@g.us';
const USER = '5511888888888:3@s.whatsapp.net';

function criarSocket() {
  const eventos = [];
  return {
    eventos,
    user: { id: USER },
    async sendMessage(jid, payload) {
      eventos.push({ tipo: 'sendMessage', jid, payload });
    },
    async relayMessage(jid, message, options) {
      eventos.push({ tipo: 'relayMessage', jid, message, options });
    },
  };
}

test('menu principal de Pets apresenta as quatro secções em lista Native Flow', async () => {
  const sock = criarSocket();
  await handleMenuPet(sock, { key: { remoteJid: GROUP } }, GROUP, () => '!');

  assert.equal(sock.eventos.length, 1);
  const evento = sock.eventos[0];
  assert.equal(evento.tipo, 'relayMessage');
  const interactive = evento.message.interactiveMessage;
  const native = interactive.nativeFlowMessage.buttons[0];
  assert.equal(native.name, 'single_select');
  assert.match(interactive.body.text, /O QUE É O TICO PETS/);
  assert.match(interactive.body.text, /CAPTURA & COLECÇÃO/);
  assert.match(interactive.body.text, /treinar durante 20 minutos/);
  assert.match(interactive.body.text, /duelos e corridas/);
  assert.match(interactive.body.text, /lista completa de comandos/);
  const params = JSON.parse(native.buttonParamsJson);
  assert.deepEqual(params.sections[0].rows.map(row => row.id), [
    'tico:pet:menu:1',
    'tico:pet:menu:2',
    'tico:pet:menu:3',
    'tico:pet:menu:4',
  ]);
});

test('submenu de treinamento inclui comando e botão para voltar', async () => {
  const sock = criarSocket();
  await handleMenuPet(sock, { key: { remoteJid: GROUP } }, GROUP, () => '!', '2', {
    modoInterface: 'interativo',
  });

  const evento = sock.eventos[0];
  assert.equal(evento.tipo, 'relayMessage');
  const interactive = evento.message.interactiveMessage;
  assert.match(interactive.body.text, /COMO UTILIZAR/);
  assert.match(interactive.body.text, /enviartreino/);
  assert.match(interactive.body.text, /treinoativo/);
  const button = interactive.nativeFlowMessage.buttons[0];
  assert.equal(button.name, 'quick_reply');
  assert.equal(JSON.parse(button.buttonParamsJson).id, 'tico:pet:menu:back');
});

test('preferência legada tradicional é ignorada e Pets continua interativo', async () => {
  const sock = criarSocket();
  await handleMenuPet(sock, { key: { remoteJid: GROUP } }, GROUP, () => '!', '', {
    modoInterface: 'tradicional',
  });

  assert.equal(sock.eventos.length, 1);
  assert.equal(sock.eventos[0].tipo, 'relayMessage');
  const interactive = sock.eventos[0].message.interactiveMessage;
  assert.match(interactive.body.text, /O QUE É O TICO PETS/);
  assert.equal(interactive.nativeFlowMessage.buttons[0].name, 'single_select');
});


test('sistema de Pets usa o cabeçalho oficial e mantém o conteúdo explicativo', async () => {
  const sock = criarSocket();
  await handleSistemaPet(sock, { key: { remoteJid: GROUP } }, GROUP, () => '!');

  assert.equal(sock.eventos.length, 1);
  const evento = sock.eventos[0];
  assert.equal(evento.tipo, 'sendMessage');
  const linhas = evento.payload.text.split('\n');
  const stringWidth = require('string-width');
  const indiceFecho = linhas.findIndex((linha, indice) => indice > 0 && linha.startsWith('╰'));
  assert.match(linhas[0], /^╭─+ ⋆｡°✧°｡⋆ ─+╮$/u);
  assert.ok(indiceFecho > 0, 'o cabeçalho deve ter a moldura inferior');
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[indiceFecho]));
  assert.match(evento.payload.text, /┋✦﹝📘 COMO\n┋  FUNCIONA O TICO\n┋  PETS﹞/u);
  assert.match(evento.payload.text, /┋✦ 🎯 CAPTURA &\n┋  COLEÇÃO ✦/u);
  assert.match(evento.payload.text, /!menupet/u);
});

test('submenu interativo de desafios apresenta apenas os nomes dos comandos', async () => {
  const sock = criarSocket();
  await handleMenuPet(sock, { key: { remoteJid: GROUP } }, GROUP, () => '!', '3', {
    modoInterface: 'interativo',
  });

  const evento = sock.eventos[0];
  assert.equal(evento.tipo, 'relayMessage');
  const body = evento.message.interactiveMessage.body.text;
  assert.match(body, /desafiapet/u);
  assert.match(body, /corridapet/u);
  assert.doesNotMatch(body, /@|marque uma pessoa|marque duas pessoas/iu);
});
