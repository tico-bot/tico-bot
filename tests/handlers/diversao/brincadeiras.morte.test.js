'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MORTES_ADICIONAIS,
  CAUSAS_MORTE,
  handleMorte,
} = require('../../../src/handlers/diversao/brincadeiras');

const GROUP = '120363000000000000@g.us';
const SENDER = '5511999999999@s.whatsapp.net';
const TARGET = '5511888888888@s.whatsapp.net';

function context() {
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const msg = { key: { participant: SENDER, remoteJid: GROUP } };
  return { sent, sock, msg };
}

test('o banco acrescenta exatamente 200 causas novas e mantém 220 opções únicas', () => {
  assert.equal(MORTES_ADICIONAIS.length, 200);
  assert.equal(new Set(MORTES_ADICIONAIS).size, 200);
  assert.equal(CAUSAS_MORTE.length, 220);
  assert.equal(new Set(CAUSAS_MORTE).size, 220);
});

test('handleMorte envia o novo cartão, idade dentro do intervalo e causa sorteada', async t => {
  const originalRandom = Math.random;
  let chamadas = 0;
  Math.random = () => chamadas++ === 0 ? 0 : 0;
  t.after(() => { Math.random = originalRandom; });

  const { sent, sock, msg } = context();
  await handleMorte(sock, msg, {}, GROUP, 'Pessoa Teste', { [SENDER]: 'Pessoa Teste' });

  assert.equal(sent.length, 1);
  const [jid, payload, options] = sent[0];
  assert.equal(jid, GROUP);
  const linhas = payload.text.split(/\r?\n/u);
  assert.match(payload.text, /DESTINO REVELADO/);
  assert.equal(linhas[1], '┋✦ 🔮 DESTINO REVELADO ✦');
  assert.match(linhas[0], /^┏┉.*┓$/u);
  assert.match(linhas[2], /^┗┉.*┛$/u);
  assert.equal(linhas[3], '┋✧ 💀 PREVISÃO DE MORTE ✧');
  assert.match(payload.text, /Pessoa Teste/);
  assert.match(payload.text, /Idade prevista:\* 20 anos/);
  assert.match(payload.text, /CAUSA MORTIS/);
  assert.match(payload.text, /casca de banana/);
  assert.match(payload.text, /Não leve a sério/);
  assert.deepEqual(payload.mentions, []);
  assert.equal(options.quoted, msg);
});

test('handleMorte marca corretamente a pessoa mencionada no WhatsApp', async t => {
  const originalRandom = Math.random;
  let chamadas = 0;
  Math.random = () => chamadas++ === 0 ? 0.5 : 0.999999;
  t.after(() => { Math.random = originalRandom; });

  const { sent, sock, msg } = context();
  const content = {
    extendedTextMessage: {
      contextInfo: { mentionedJid: [TARGET] },
    },
  };
  const contactNames = { [TARGET]: 'Pessoa Marcada' };

  await handleMorte(sock, msg, content, GROUP, 'Autor', contactNames);

  assert.equal(sent.length, 1);
  const payload = sent[0][1];
  assert.match(payload.text, /Pessoa Marcada/);
  assert.match(payload.text, /@5511888888888/);
  assert.match(payload.text, /Idade prevista:\* 60 anos/);
  assert.ok(payload.text.includes(MORTES_ADICIONAIS.at(-1)));
  assert.deepEqual(payload.mentions, [TARGET]);
});

test('todas as novas causas são textos válidos e não estão vazias', () => {
  for (const causa of MORTES_ADICIONAIS) {
    assert.equal(typeof causa, 'string');
    assert.ok(causa.trim().length > 10);
    assert.equal(causa, causa.trim());
  }
});
