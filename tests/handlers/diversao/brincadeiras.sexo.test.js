'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { handleSexo } = require('../../../src/handlers/diversao/brincadeiras');

const VIDEO_PATH = path.resolve(__dirname, '..', '..', '..', 'Audio-Image', 'comandosexo.mp4');
const SENDER = '5561999999999@s.whatsapp.net';
const TARGET = '5511888888888@s.whatsapp.net';
const GROUP = '120363000000000093@g.us';

async function executarSexo(t, percentagem) {
  const originalRandom = Math.random;
  let chamada = 0;
  Math.random = () => chamada++ === 0 ? percentagem / 101 : 0;
  t.after(() => { Math.random = originalRandom; });

  const enviadas = [];
  const sock = {
    async sendMessage(...args) {
      enviadas.push(args);
    },
  };
  const msg = {
    key: { participant: SENDER, remoteJid: GROUP },
  };
  const content = {
    extendedTextMessage: {
      contextInfo: { mentionedJid: [TARGET] },
    },
  };
  const contactNames = { [TARGET]: 'Pessoa Marcada' };

  await handleSexo(sock, msg, content, GROUP, 'Autor', contactNames);
  return { enviadas, msg };
}

test('com /sexo acima de 60%, envia comandosexo.mp4 com o sexômetro na legenda', async t => {
  assert.ok(fs.existsSync(VIDEO_PATH), 'comandosexo.mp4 precisa existir na pasta Audio-Image');
  const videoOriginal = fs.readFileSync(VIDEO_PATH);
  const { enviadas, msg } = await executarSexo(t, 61);

  assert.equal(enviadas.length, 1);
  const [jid, payload, options] = enviadas[0];
  assert.equal(jid, GROUP);
  assert.ok(Buffer.isBuffer(payload.video));
  assert.deepEqual(payload.video, videoOriginal);
  assert.match(payload.caption, /SEXÔMETRO/);
  assert.match(payload.caption, /61%/);
  assert.deepEqual(payload.mentions, [TARGET]);
  assert.equal(options.quoted, msg);
});

test('com /sexo em 60% ou menos, mantém a resposta em texto', async t => {
  const { enviadas, msg } = await executarSexo(t, 60);

  assert.equal(enviadas.length, 1);
  const [jid, payload, options] = enviadas[0];
  assert.equal(jid, GROUP);
  assert.equal(typeof payload.text, 'string');
  assert.match(payload.text, /SEXÔMETRO/);
  assert.match(payload.text, /60%/);
  assert.equal(payload.video, undefined);
  assert.deepEqual(payload.mentions, [TARGET]);
  assert.equal(options.quoted, msg);
});
