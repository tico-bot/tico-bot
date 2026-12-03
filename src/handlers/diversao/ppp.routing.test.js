'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleCommand } = require('./ppp');

test('o handler PPP ignora comandos que não pertencem ao sistema', async () => {
  const sock = { sendMessage: async () => {} };
  const handled = await handleCommand(
    sock, { key: { remoteJid: 'grupo@g.us' } },
    'grupo@g.us', 'a@s.whatsapp.net', [], 'Alex', '!quiz', () => '!'
  );
  assert.equal(handled, false);
});

test('o handler PPP reconhece comandos próprios e não processa sem identidade', async () => {
  const enviados = [];
  const sock = {
    sendMessage: async (_jid, payload) => enviados.push(payload.text),
  };
  const msg = { key: { remoteJid: 'grupo@g.us' } };
  const handled = await handleCommand(
    sock, msg, 'grupo@g.us', null, [], 'Alex', '!ppp', () => '!'
  );

  assert.equal(handled, true);
  assert.match(enviados[0], /identificar sua conta/i);
});

test('comandos de foto, sexo e género estão registados no PPP', async () => {
  const enviados = [];
  const sock = { sendMessage: async (_jid, payload) => enviados.push(payload.text) };
  const msg = { key: { remoteJid: 'grupo@g.us' } };
  for (const command of ['!fotoppp', '/fotoppp', '!sexoppp masculino', '!generoppp mulher']) {
    const handled = await handleCommand(
      sock, msg, 'grupo@g.us', null, [], 'Alex', command, () => '!', {}
    );
    assert.equal(handled, true);
  }
  assert.equal(enviados.length, 4);
  assert.ok(enviados.every(text => /identificar sua conta/i.test(text)));
});
