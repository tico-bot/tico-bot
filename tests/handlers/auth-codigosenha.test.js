'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleCodigoSenha } = require('../../src/handlers/auth-codigosenha');

const pn = '5511999999999@s.whatsapp.net';
const lid = '1234567890123@lid';

function setup({ accounts = [{ idWhatsApp: pn, username: 'member', passwordHash: 'hashed' }], currentOtp = null } = {}) {
  const state = { otp: null, invalidated: [], accountQuery: null, otpQuery: null };
  const Usuario = {
    find(query) {
      state.accountQuery = query;
      return {
        select() { return this; },
        async lean() { return accounts; },
      };
    },
  };
  const OtpCadastro = {
    findOne(query) {
      state.otpQuery = query;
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
      return { _id: 'otp-password-1' };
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
      getSenderJid: message => message.key.remoteJid,
      getAlternateSenderJids: message => [message.key.senderPn, message.key.senderLid].filter(Boolean),
      normalizarJidUsuario: value => String(value || '').trim().toLowerCase(),
      extrairNumero: value => String(value || '').split('@')[0],
      resolvePhoneAndJid: async () => ({ pnJid: pn, lidJid: lid }),
      hashOtpCode: value => 'hash:' + value,
      randomInt: () => 765432,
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

function privateMessage({ remoteJid = pn, text = '/codigosenha' } = {}) {
  return {
    key: { remoteJid, fromMe: false, senderPn: pn, senderLid: lid },
    message: { conversation: text },
  };
}

test('/codigosenha emite OTP exclusivo para alteração de senha no privado', async () => {
  const { state, dependencies } = setup();
  const sent = socket();

  await handleCodigoSenha(sent.sock, privateMessage(), pn, dependencies);

  assert.equal(sent.sent.length, 1);
  assert.equal(sent.sent[0].destination, pn);
  assert.match(sent.sent[0].payload.text, /765432/);
  assert.match(sent.sent[0].payload.text, /15 minutos/);
  assert.equal(state.otp.query.idWhatsApp, pn);
  assert.equal(state.otp.query.finalidade, 'alteracao_senha');
  assert.equal(state.otp.update.$set.codigo, 'hash:765432');
  assert.equal(state.otp.update.$set.finalidade, 'alteracao_senha');
  assert.equal(state.otp.update.$set.usado, false);
  assert.ok(state.otp.update.$set.expiresAt instanceof Date);
  assert.equal(state.invalidated[0].query.finalidade, 'alteracao_senha');
});

test('/codigosenha em grupo avisa e não cria nem envia OTP', async () => {
  const { state, dependencies } = setup();
  const sent = socket();
  const group = 'grupo@g.us';
  const message = { key: { remoteJid: group, participant: pn, fromMe: false }, message: { conversation: '/codigosenha' } };

  await handleCodigoSenha(sent.sock, message, group, dependencies);

  assert.equal(sent.sent.length, 1);
  assert.equal(sent.sent[0].destination, group);
  assert.match(sent.sent[0].payload.text, /só funciona no privado/i);
  assert.equal(state.otp, null);
  assert.equal(state.invalidated.length, 0);
});

test('/codigosenha ignora chats de status e outros destinos que não sejam privados', async () => {
  const { state, dependencies } = setup();
  const sent = socket();
  const message = {
    key: { remoteJid: 'status@broadcast', fromMe: false, senderPn: pn },
    message: { conversation: '/codigosenha' },
  };

  await handleCodigoSenha(sent.sock, message, 'status@broadcast', dependencies);

  assert.equal(sent.sent.length, 0);
  assert.equal(state.otp, null);
  assert.equal(state.invalidated.length, 0);
});

test('/codigosenha usa a conta legada LID quando o PN relacionado não tem credenciais', async () => {
  const legacyLid = { idWhatsApp: lid, username: 'legacy_user', passwordHash: 'legacy-hash' };
  const blankPn = { idWhatsApp: pn, username: null, passwordHash: null };
  const { state, dependencies } = setup({ accounts: [blankPn, legacyLid] });
  const sent = socket();

  await handleCodigoSenha(sent.sock, privateMessage(), pn, dependencies);

  assert.equal(state.otp.query.idWhatsApp, lid);
  assert.equal(state.otp.update.$set.finalidade, 'alteracao_senha');
  assert.equal(sent.sent[0].destination, pn);
});

test('/codigosenha respeita intervalo mínimo de emissão', async () => {
  const { state, dependencies } = setup({ currentOtp: { updatedAt: new Date() } });
  const sent = socket();

  await handleCodigoSenha(sent.sock, privateMessage(), pn, dependencies);

  assert.equal(sent.sent.length, 1);
  assert.match(sent.sent[0].payload.text, /aguarde 2 minutos/i);
  assert.equal(state.otp, null);
});

test('/codigosenha não gera OTP para número sem conta social', async () => {
  const { state, dependencies } = setup({ accounts: [{ idWhatsApp: pn, username: null, passwordHash: null }] });
  const sent = socket();

  await handleCodigoSenha(sent.sock, privateMessage(), pn, dependencies);

  assert.equal(sent.sent.length, 1);
  assert.match(sent.sent[0].payload.text, /Não encontrei uma conta/i);
  assert.equal(state.otp, null);
});
