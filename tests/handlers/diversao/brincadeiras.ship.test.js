'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const LidMapping = require('../../../src/models/LidMapping');
const { handleShip } = require('../../../src/handlers/diversao/brincadeiras');

function criarContextoShip(mentionedJid) {
  const enviados = [];
  const sock = {
    sendMessage: async (...args) => enviados.push(args),
  };
  const msg = {
    key: {
      participant: '5511999999999@s.whatsapp.net',
      remoteJid: '120363000000000000@g.us',
    },
  };
  const content = {
    extendedTextMessage: {
      contextInfo: { mentionedJid },
    },
  };
  const nomes = {
    '5511888888888@s.whatsapp.net': 'Ana',
    '5511777777777@s.whatsapp.net': 'Bruno',
  };

  return { sock, msg, content, nomes, enviados };
}

test('handleShip envia relatório completo e mantém as menções dos participantes', async () => {
  const jid1 = '5511888888888@s.whatsapp.net';
  const jid2 = '5511777777777@s.whatsapp.net';
  const { sock, msg, content, nomes, enviados } = criarContextoShip([jid1, jid2]);

  await handleShip(sock, msg, content, msg.key.remoteJid, nomes);

  assert.equal(enviados.length, 1);
  const [destino, payload, options] = enviados[0];
  assert.equal(destino, msg.key.remoteJid);
  assert.deepEqual(payload.mentions, [jid1, jid2]);
  assert.equal(options.quoted, msg);

  for (const trecho of [
    'RELATÓRIO DE COMPATIBILIDADE',
    'Ana',
    'Bruno',
    'Nome do ship',
    'Compatibilidade:',
    'Classificação:',
    'Química:',
    'Sintonia:',
    'Potencial:',
    'Análise do Cupido:',
    'Veredito:',
    'Conselho do Cupido:',
    'Resultado aleatório',
  ]) {
    assert.ok(payload.text.includes(trecho), 'O relatório deveria conter: ' + trecho);
  }
});

test('handleShip explica como usar quando faltam menções', async () => {
  const { sock, msg, content, nomes, enviados } = criarContextoShip(['5511888888888@s.whatsapp.net']);

  await handleShip(sock, msg, content, msg.key.remoteJid, nomes);

  assert.equal(enviados.length, 1);
  assert.match(enviados[0][1].text, /duas pessoas diferentes/i);
  assert.match(enviados[0][1].text, /!ship @fulano @ciclano/);
});

test('handleShip rejeita quando a mesma pessoa é marcada duas vezes', async () => {
  const jid = '5511888888888@s.whatsapp.net';
  const { sock, msg, content, nomes, enviados } = criarContextoShip([jid, jid]);

  await handleShip(sock, msg, content, msg.key.remoteJid, nomes);

  assert.equal(enviados.length, 1);
  assert.match(enviados[0][1].text, /duas pessoas diferentes/i);
});

test('handleShip rejeita a mesma conta quando uma menção vem como LID e a outra como PN', async t => {
  const lid = '104535947214891@lid';
  const pn = '5514997282318@s.whatsapp.net';
  const originalFind = LidMapping.find;
  LidMapping.find = query => {
    const conditions = query?.$or || [query || {}];
    const rows = [{ lid, pn }].filter(mapping => conditions.some(condition =>
      condition?.lid?.$in?.includes(mapping.lid) ||
      condition?.pn?.$in?.includes(mapping.pn)
    ));
    return {
      select() { return this; },
      lean: async () => rows,
    };
  };
  t.after(() => { LidMapping.find = originalFind; });

  const { sock, msg, content, nomes, enviados } = criarContextoShip([lid, pn]);
  await handleShip(sock, msg, content, msg.key.remoteJid, nomes);

  assert.equal(enviados.length, 1);
  assert.match(enviados[0][1].text, /duas pessoas diferentes/i);
});