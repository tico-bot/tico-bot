'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const stringWidth = require('string-width');
const { criarMensagemConfirmacaoPix } = require('./transferencia');

test('confirmação do PIX usa cabeçalho próprio dentro da moldura Tico', () => {
  const targetJid = '5511999999999@s.whatsapp.net';
  const userId = '5511888888888@s.whatsapp.net';
  const mensagem = criarMensagemConfirmacaoPix({
    quantia: 125,
    resultado: { de: { gold: 875 } },
    targetJid,
    userId,
  });

  const linhas = mensagem.text.split('\n');
  assert.match(linhas[0], /^┏/u);
  assert.equal(linhas[1], '┋✦ ✅ TRANSFERÊNCIA REALIZADA ✅ ✦');
  assert.match(linhas[2], /^┗/u);
  assert.ok(stringWidth(linhas[0]) >= stringWidth(linhas[1]) + 8);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.match(mensagem.text, /125 prata/u);
  assert.match(mensagem.text, /@5511999999999/u);
  assert.match(mensagem.text, /875 prata/u);
  assert.doesNotMatch(mensagem.text, /RESPOSTA|undefined|null/u);
  assert.deepEqual(mensagem.mentions, [targetJid, userId]);
});

test('confirmação do PIX tolera saldo ausente e destinatário sem JID', () => {
  const mensagem = criarMensagemConfirmacaoPix({
    quantia: 20,
    resultado: null,
    targetJid: null,
    userId: null,
  });

  assert.match(mensagem.text, /20 prata/u);
  assert.match(mensagem.text, /0 prata/u);
  assert.doesNotMatch(mensagem.text, /undefined|null/u);
  assert.deepEqual(mensagem.mentions, []);
});
