'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const menus = require('./index');

test('menu próprio do PPP mostra foto, sexo, gênero e comandos privados', async () => {
  const enviados = [];
  const jid = 'ppp-menu-test@g.us';
  const sock = {
    sendMessage: async (_jid, payload) => enviados.push(payload.text),
  };
  const msg = { key: { remoteJid: jid }, message: {} };

  await menus.handleMenuPPP(sock, msg, jid, () => '#');

  assert.equal(enviados.length, 1);
  const texto = enviados[0];
  assert.match(texto, /PPP TICO/);
  assert.match(texto, /#regppp <idade>/);
  assert.match(texto, /#ppp/);
  assert.match(texto, /#pega <código>/);
  assert.match(texto, /#fotoppp whatsapp/);
  assert.match(texto, /#sexoppp masculino\/feminino\/intersexo/);
  assert.match(texto, /#generoppp homem\/mulher/);
  assert.match(texto, /Sexo e gênero são diferentes/i);
  assert.match(texto, /Pega, Pensa e Passa são escolhas privadas/i);
  assert.match(texto, /não divulga números de telefone/i);
  assert.doesNotMatch(texto, /site|página web|dashboard/i);
});
