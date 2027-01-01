'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { createInternalBotRouter } = require('../../src/routes/internal-bot');
const { formatarSaidaTico } = require('../../src/services/tico-messages/socket');
const { assertTituloCabecalhoContem } = require('../helpers/cabecalho-cartao');

const SECRET = 'test-bridge-secret-with-more-than-32-characters';
const originalSecret = process.env.BOT_BRIDGE_SECRET;
process.env.BOT_BRIDGE_SECRET = SECRET;

async function createServer(overrides = {}) {
  const sent = [];
  const socket = {
    async sendMessage(jid, message) { sent.push({ jid, message }); },
    async groupParticipantsUpdate(groupJid, participants, action) {
      sent.push({ groupJid, participants, action });
    },
  };
  const dependencies = {
    getBotSock: () => socket,
    synchronizeGroups: async () => {},
    invalidateGroupConfigCache: async () => {},
    setWelcome: async () => {},
    ...overrides,
  };

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/internal/bot', createInternalBotRouter(dependencies));
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  return {
    sent,
    server,
    url: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

function signedHeaders(requestPath, body, options = {}) {
  const timestamp = String(options.timestamp ?? Date.now());
  const nonce = options.nonce || crypto.randomBytes(18).toString('base64url');
  const serialized = JSON.stringify(body);
  const bodyHash = crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
  const canonical = [timestamp, nonce, 'POST', requestPath, bodyHash].join('\n');
  const signature = crypto.createHmac('sha256', SECRET).update(canonical, 'utf8').digest('hex');
  return {
    'Content-Type': 'application/json',
    'X-Tico-Timestamp': timestamp,
    'X-Tico-Nonce': nonce,
    'X-Tico-Signature': signature,
  };
}

async function post(server, path, body, headers = {}) {
  return fetch(server.url + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('a ponte rejeita requisições sem assinatura', async t => {
  const instance = await createServer();
  t.after(instance.close);
  const response = await post(instance, '/internal/bot/status', {});
  assert.equal(response.status, 401);
});

test('a ponte aceita HMAC válido e encaminha somente texto para o socket', async t => {
  const instance = await createServer();
  t.after(instance.close);
  const path = '/internal/bot/send-message';
  const body = { jid: '5511999999999@s.whatsapp.net', text: 'Código de teste' };
  const response = await post(instance, path, body, signedHeaders(path, body));
  assert.equal(response.status, 200);
  assert.deepEqual(instance.sent, [{ jid: body.jid, message: { text: body.text } }]);
});

test('envia imagem e legenda juntos em uma única chamada e nunca texto avulso', async t => {
  const instance = await createServer();
  t.after(instance.close);
  const jpeg = await require('sharp')({ create: { width: 48, height: 48, channels: 3, background: '#ffcc00' } }).jpeg().toBuffer();
  const path = '/internal/bot/send-image-message';
  const body = { jid: '120363000000000001@g.us', text: 'Feliz 2027!', imageBase64: jpeg.toString('base64') };
  assert.equal((await post(instance, path, body)).status, 401);
  assert.equal((await post(instance, path, body, signedHeaders(path, body))).status, 200);
  assert.deepEqual(instance.sent, [{ jid: body.jid, message: { image: jpeg, caption: body.text, mimetype: 'image/jpeg' } }]);
  for (const imageBase64 of ['not base64!', Buffer.from('svg').toString('base64'), 'A'.repeat(900000)]) {
    const invalid = { ...body, imageBase64 };
    assert.equal((await post(instance, path, invalid, signedHeaders(path, invalid))).status, 400);
  }
  assert.equal(instance.sent.length, 1);
});

test('a ponte pré-visualiza comunicados com o mesmo formatador geral do socket', async t => {
  const instance = await createServer();
  t.after(instance.close);
  const path = '/internal/bot/preview-message';
  const body = {
    text: '🎄✨ FELIZ NATAL!\nQue esta noite seja repleta de alegria, paz e amor.\nDesejamos boas festas a todos os grupos.\nQue o próximo ano seja ainda melhor para nossa comunidade.',
  };
  const response = await post(instance, path, body, signedHeaders(path, body));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.preview, formatarSaidaTico(body.text));
  assert.match(result.preview, /^┏┉/u);
  assertTituloCabecalhoContem(result.preview, /FELIZ NATAL!/u);
  assert.deepEqual(instance.sent, []);
});

test('a ponte rejeita replay do mesmo nonce', async t => {
  const instance = await createServer();
  t.after(instance.close);
  const path = '/internal/bot/status';
  const body = {};
  const headers = signedHeaders(path, body);
  assert.equal((await post(instance, path, body, headers)).status, 200);
  assert.equal((await post(instance, path, body, headers)).status, 401);
});

test('a ponte rejeita assinatura expirada', async t => {
  const instance = await createServer();
  t.after(instance.close);
  const path = '/internal/bot/status';
  const body = {};
  const headers = signedHeaders(path, body, { timestamp: Date.now() - 120000 });
  assert.equal((await post(instance, path, body, headers)).status, 401);
});

test('a ponte valida JID e limites antes de executar ações', async t => {
  const instance = await createServer();
  t.after(instance.close);
  const path = '/internal/bot/send-message';
  const body = { jid: 'not-a-jid', text: 'Mensagem' };
  const response = await post(instance, path, body, signedHeaders(path, body));
  assert.equal(response.status, 400);
  assert.equal(instance.sent.length, 0);
});

test('a ponte responde indisponível quando o WhatsApp está desconectado', async t => {
  const instance = await createServer({ getBotSock: () => null });
  t.after(instance.close);
  const path = '/internal/bot/status';
  const body = {};
  const response = await post(instance, path, body, signedHeaders(path, body));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { online: false, imageBroadcast: true });
});

test.after(() => {
  if (originalSecret === undefined) delete process.env.BOT_BRIDGE_SECRET;
  else process.env.BOT_BRIDGE_SECRET = originalSecret;
});

test('a ponte confirma remoção por PN/LID e rejeita resposta de outro participante', async t => {
  const body = { groupJid: '120363000000000000@g.us', participantJid: '5511999999999@s.whatsapp.net' };
  let response = [{ jid: '123456789012345@lid', phoneNumber: body.participantJid, status: '200' }];
  const instance = await createServer({ getBotSock: () => ({ groupParticipantsUpdate: async () => response }) });
  t.after(instance.close);
  const path = '/internal/bot/remove-member';
  assert.equal((await post(instance, path, body, signedHeaders(path, body))).status, 200);
  response = [{ jid: '5511000000043@s.whatsapp.net', status: '200' }];
  assert.equal((await post(instance, path, body, signedHeaders(path, body))).status, 502);
});

test('economy bridge rejects unsigned or replayed request and forwards only signed payload', async t => {
  const { adminEconomy } = require('../../src/services/tico-admin-economy');
  const instance = await createServer();
  t.after(instance.close);
  const route = '/internal/bot/economy/correction';
  const body = { actorId: '5511999999999@s.whatsapp.net', action: 'remove', payload: { valor: 7 } };
  const calls = [];
  t.mock.method(adminEconomy, 'execute', async (...args) => { calls.push(args); return { ok: true }; });
  assert.equal((await post(instance, route, body)).status, 401);
  const headers = signedHeaders(route, body);
  assert.equal((await post(instance, route, body, headers)).status, 200);
  assert.deepEqual(calls, [[body.actorId, body.action, body.payload]]);
  assert.equal((await post(instance, route, body, headers)).status, 401);
  assert.equal(calls.length, 1);
});
