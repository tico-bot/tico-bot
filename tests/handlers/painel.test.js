'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../helpers/texto-formatado');

const identity = require('../../src/utils/identity/identity');

const originals = {
  resolvePhoneAndJid: identity.resolvePhoneAndJid,
  resolveDisplayName: identity.resolveDisplayName,
};

let phoneResolutionCalls = 0;
let displayNameCalls = 0;

identity.resolvePhoneAndJid = async jid => {
  phoneResolutionCalls += 1;
  if (jid.endsWith('@lid')) {
    return {
      resolvedJid: '5511999999999@s.whatsapp.net',
      pnJid: '5511999999999@s.whatsapp.net',
      lidJid: jid,
      number: '5511999999999',
    };
  }
  return {
    resolvedJid: jid,
    pnJid: jid,
    lidJid: null,
    number: jid.split('@')[0],
  };
};
identity.resolveDisplayName = async () => {
  displayNameCalls += 1;
  return 'Conta de teste';
};

const { handleMeuPainel } = require('../../src/handlers/painel');

test.after(() => {
  identity.resolvePhoneAndJid = originals.resolvePhoneAndJid;
  identity.resolveDisplayName = originals.resolveDisplayName;
});

function criarSocket() {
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

function criarDependencias({ accounts = [], extraAliases = [] } = {}) {
  const state = { query: null, fields: null };
  const dependencies = {
    Usuario: {
      find(query) {
        state.query = query;
        return {
          select(fields) {
            state.fields = fields;
            return this;
          },
          async lean() {
            return accounts;
          },
        };
      },
    },
    resolveIdentityAliases: async values => [...new Set([...values, ...extraAliases])],
  };
  return { state, dependencies };
}

test('meupainel em grupo apenas avisa no próprio grupo e não tenta enviar privado', async () => {
  phoneResolutionCalls = 0;
  displayNameCalls = 0;
  const chat = criarSocket();
  const grupo = '120363000000000000@g.us';
  const msg = {
    key: {
      remoteJid: grupo,
      participant: '5511999999999@s.whatsapp.net',
      fromMe: false,
    },
    pushName: 'Conta de teste',
  };

  await handleMeuPainel(chat.sock, msg, grupo);

  assert.equal(chat.sent.length, 1);
  assert.equal(chat.sent[0].destination, grupo);
  assert.match(juntarContinuacoesVisuais(chat.sent[0].payload.text), /só funciona no privado/i);
  assert.equal(phoneResolutionCalls, 0);
  assert.equal(displayNameCalls, 0);
});

test('meupainel no privado envia pré-cadastro quando não encontra conta com credenciais', async () => {
  phoneResolutionCalls = 0;
  displayNameCalls = 0;
  const chat = criarSocket();
  const pn = '5511999999999@s.whatsapp.net';
  const msg = {
    key: { remoteJid: pn, fromMe: false },
    pushName: 'Conta de teste',
  };
  const { state, dependencies } = criarDependencias();

  await handleMeuPainel(chat.sock, msg, pn, dependencies);

  assert.equal(chat.sent.length, 1);
  assert.equal(chat.sent[0].destination, pn);
  assert.match(juntarContinuacoesVisuais(chat.sent[0].payload.text), /TICO • PRÉ-CADASTRO/);
  assert.match(juntarContinuacoesVisuais(chat.sent[0].payload.text), /nome=Conta\+de\+teste/);
  assert.match(juntarContinuacoesVisuais(chat.sent[0].payload.text), /telefone=5511999999999/);
  assert.ok(state.query.idWhatsApp.$in.includes(pn));
  assert.equal(state.fields, 'idWhatsApp username email passwordHash');
  assert.equal(phoneResolutionCalls, 1);
  assert.equal(displayNameCalls, 1);
});

test('meupainel reconhece números internacionais e mantém o PN E.164 exato', async () => {
  const chat = criarSocket();
  const pn = '351912345678@s.whatsapp.net';
  const msg = { key: { remoteJid: pn, fromMe: false }, pushName: 'Conta internacional' };
  const { state, dependencies } = criarDependencias();

  await handleMeuPainel(chat.sock, msg, pn, dependencies);

  assert.equal(chat.sent.length, 1);
  assert.match(juntarContinuacoesVisuais(chat.sent[0].payload.text), /telefone=351912345678/);
  assert.ok(state.query.idWhatsApp.$in.includes(pn));
});

test('meupainel reconhece conta social já cadastrada pelo JID do WhatsApp', async () => {
  phoneResolutionCalls = 0;
  displayNameCalls = 0;
  const chat = criarSocket();
  const pn = '5511999999999@s.whatsapp.net';
  const msg = { key: { remoteJid: pn, fromMe: false }, pushName: 'Conta de teste' };
  const { state, dependencies } = criarDependencias({
    accounts: [{ idWhatsApp: pn, username: 'conta', email: 'privado@example.com', passwordHash: 'hash' }],
  });

  await handleMeuPainel(chat.sock, msg, pn, dependencies);

  assert.equal(chat.sent.length, 1);
  assert.match(juntarContinuacoesVisuais(chat.sent[0].payload.text), /CONTA EXISTENTE/);
  assert.match(juntarContinuacoesVisuais(chat.sent[0].payload.text), /\/recuperar/);
  assert.doesNotMatch(juntarContinuacoesVisuais(chat.sent[0].payload.text), /privado@example\.com|felipe|hash/);
  assert.doesNotMatch(juntarContinuacoesVisuais(chat.sent[0].payload.text), /cadastro\.html/);
  assert.equal(displayNameCalls, 0);
  assert.ok(state.query.idWhatsApp.$in.includes(pn));
});

test('meupainel reconhece conta existente em variante brasileira do PN', async () => {
  const chat = criarSocket();
  const pn = '5565993354137@s.whatsapp.net';
  const varianteSemDdi = '65993354137@s.whatsapp.net';
  const msg = { key: { remoteJid: pn, fromMe: false }, pushName: 'Conta de teste' };
  const { state, dependencies } = criarDependencias({
    accounts: [{ idWhatsApp: varianteSemDdi, username: 'felipe', passwordHash: 'hash' }],
    extraAliases: [varianteSemDdi],
  });

  await handleMeuPainel(chat.sock, msg, pn, dependencies);

  assert.equal(chat.sent.length, 1);
  assert.match(juntarContinuacoesVisuais(chat.sent[0].payload.text), /CONTA EXISTENTE/);
  assert.ok(state.query.idWhatsApp.$in.includes(varianteSemDdi));
});

test('meupainel reconhece conta PN quando a mensagem chega identificada como LID', async () => {
  phoneResolutionCalls = 0;
  const chat = criarSocket();
  const lid = '123456789012345@lid';
  const pn = '5511999999999@s.whatsapp.net';
  const msg = {
    key: { remoteJid: lid, fromMe: false, senderPn: pn },
    pushName: 'Conta de teste',
  };
  const { state, dependencies } = criarDependencias({
    accounts: [{ idWhatsApp: pn, username: 'conta', passwordHash: 'hash' }],
  });

  await handleMeuPainel(chat.sock, msg, lid, dependencies);

  assert.equal(chat.sent.length, 1);
  assert.match(juntarContinuacoesVisuais(chat.sent[0].payload.text), /CONTA EXISTENTE/);
  assert.ok(state.query.idWhatsApp.$in.includes(lid));
  assert.ok(state.query.idWhatsApp.$in.includes(pn));
});

test('meupainel não inicia cadastro quando a identidade PN está ambígua', async () => {
  const chat = criarSocket();
  const pn1 = '5511999999999@s.whatsapp.net';
  const pn2 = '5511888888888@s.whatsapp.net';
  const msg = { key: { remoteJid: pn1, fromMe: false }, pushName: 'Conta de teste' };
  const { dependencies } = criarDependencias();
  dependencies.resolvePhoneAndJid = async () => ({ pnJid: pn2 });

  await handleMeuPainel(chat.sock, msg, pn1, dependencies);

  assert.equal(chat.sent.length, 1);
  assert.match(juntarContinuacoesVisuais(chat.sent[0].payload.text), /não iniciei outro cadastro/i);
  assert.doesNotMatch(juntarContinuacoesVisuais(chat.sent[0].payload.text), /cadastro\.html/);
});

test('meupainel não envia cadastro quando a consulta ao banco falha', async () => {
  const chat = criarSocket();
  const pn = '5511999999999@s.whatsapp.net';
  const msg = { key: { remoteJid: pn, fromMe: false }, pushName: 'Conta de teste' };
  const { dependencies } = criarDependencias();
  dependencies.Usuario.find = () => {
    throw new Error('database unavailable');
  };

  await handleMeuPainel(chat.sock, msg, pn, dependencies);

  assert.equal(chat.sent.length, 1);
  assert.match(juntarContinuacoesVisuais(chat.sent[0].payload.text), /não iniciei outro cadastro/i);
  assert.doesNotMatch(juntarContinuacoesVisuais(chat.sent[0].payload.text), /cadastro\.html/);
});
