'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleCodigoCadastro } = require('../../src/handlers/auth-codigo');

const pn = '5511999999999@s.whatsapp.net';
const lid = '1234567890123@lid';

function createDependencies({ accounts = [], currentOtp = null } = {}) {
  const state = { otp: null, invalidated: [], query: null };
  const Usuario = {
    find(query) {
      state.query = query;
      return {
        select() { return this; },
        async lean() { return accounts; },
      };
    },
  };
  const OtpCadastro = {
    findOne() {
      return {
        select() { return this; },
        async lean() { return currentOtp; },
      };
    },
    async updateMany(query, update) {
      state.invalidated.push({ query, update });
      return { modifiedCount: 1 };
    },
    async findOneAndUpdate(query, update) {
      state.otp = { query, update };
      return { _id: 'otp-1' };
    },
    async updateOne(query, update) {
      state.invalidated.push({ query, update });
      return { modifiedCount: 1 };
    },
  };
  return {
    state,
    dependencies: {
      Usuario,
      OtpCadastro,
      normalizarJidUsuario: value => String(value || '').trim().toLowerCase(),
      extrairNumero: value => String(value || '').split('@')[0],
      resolvePhoneAndJid: async () => ({ pnJid: pn, lidJid: lid }),
      hashOtpCode: value => 'hash:' + value,
      randomInt: () => 654321,
    },
  };
}

function socket() {
  const sent = [];
  return {
    sent,
    sock: {
      async sendMessage(destination, payload, options) {
        sent.push({ destination, payload, options });
      },
    },
  };
}

function privateMessage({ remoteJid = pn, senderPn, senderLid, text = '/codigo' } = {}) {
  return {
    key: { remoteJid, fromMe: false, senderPn, senderLid },
    message: { conversation: text },
  };
}

test('/codigo gera OTP para a identidade PN/LID do próprio remetente', async () => {
  const { state, dependencies: deps } = createDependencies({
    accounts: [{ idWhatsApp: pn, username: null, passwordHash: null }],
  });
  const sent = socket();
  const msg = privateMessage({ remoteJid: lid, senderPn: pn });

  await handleCodigoCadastro(sent.sock, msg, lid, deps);

  assert.equal(sent.sent.length, 1);
  assert.equal(sent.sent[0].destination, pn);
  assert.match(sent.sent[0].payload.text, /654321/);
  assert.match(sent.sent[0].payload.text, /10 minutos/);
  assert.equal(state.otp.query.idWhatsApp, pn);
  assert.equal(state.otp.update.$set.codigo, 'hash:654321');
  assert.equal(state.otp.update.$set.finalidade, 'cadastro');
  assert.equal(state.otp.update.$set.usado, false);
  assert.ok(state.otp.update.$set.expiresAt instanceof Date);
  assert.ok(state.invalidated.length >= 1);
  assert.ok(state.query.idWhatsApp.$in.includes(lid));
});

test('/codigo ignora número escrito nos argumentos e envia ao próprio remetente', async () => {
  const { dependencies: deps } = createDependencies({
    accounts: [{ idWhatsApp: pn, username: null, passwordHash: null }],
  });
  const sent = socket();
  const msg = privateMessage({
    remoteJid: pn,
    text: '/codigo 5511888888888',
  });

  await handleCodigoCadastro(sent.sock, msg, pn, deps);

  assert.equal(sent.sent.length, 1);
  assert.equal(sent.sent[0].destination, pn);
  assert.doesNotMatch(sent.sent[0].payload.text, /5511888888888/);
});

test('/codigo recusa geração em grupos e não cria OTP', async () => {
  const { state, dependencies: deps } = createDependencies({
    accounts: [{ idWhatsApp: pn }],
  });
  const sent = socket();
  const group = 'grupo@g.us';
  const msg = {
    key: { remoteJid: group, participant: pn, fromMe: false },
    message: { conversation: '/codigo' },
  };

  await handleCodigoCadastro(sent.sock, msg, group, deps);

  assert.equal(sent.sent.length, 1);
  assert.equal(sent.sent[0].destination, group);
  assert.match(sent.sent[0].payload.text, /só funciona no privado/i);
  assert.equal(state.otp, null);
  assert.equal(state.invalidated.length, 0);
});

test('/codigo não emite OTP de cadastro para quem já possui conta social', async () => {
  const { state, dependencies: deps } = createDependencies({
    accounts: [{ idWhatsApp: pn, username: 'usuario', passwordHash: 'hash' }],
  });
  const sent = socket();

  await handleCodigoCadastro(sent.sock, privateMessage(), pn, deps);

  assert.equal(sent.sent.length, 1);
  assert.match(sent.sent[0].payload.text, /já possui uma conta/i);
  assert.match(sent.sent[0].payload.text, /recuperar/);
  assert.equal(state.otp, null);
  assert.equal(state.invalidated.length, 0);
});

test('/codigo respeita o intervalo de emissão de um código válido', async () => {
  const { state, dependencies: deps } = createDependencies({
    accounts: [{ idWhatsApp: pn }],
    currentOtp: { updatedAt: new Date() },
  });
  const sent = socket();

  await handleCodigoCadastro(sent.sock, privateMessage(), pn, deps);

  assert.equal(sent.sent.length, 1);
  assert.match(sent.sent[0].payload.text, /recentemente/);
  assert.equal(state.otp, null);
});
