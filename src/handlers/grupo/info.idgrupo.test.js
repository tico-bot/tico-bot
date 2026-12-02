'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleIdGrupo } = require('./info');

test('/idgrupo informa nome e JID quando usado por administrador do grupo', async () => {
  const group = '120363000000000101@g.us';
  const admin = '5511999999999@s.whatsapp.net';
  const sent = [];
  let metadataCalls = 0;
  const sock = {
    async groupMetadata(jid) {
      metadataCalls += 1;
      assert.equal(jid, group);
      return { subject: 'Grupo de teste', participants: [{ id: admin, admin: 'admin' }] };
    },
    async sendMessage(...args) { sent.push(args); },
  };
  const msg = { key: { remoteJid: group, participant: admin }, message: {} };

  await handleIdGrupo(sock, msg, group);

  assert.equal(metadataCalls, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /Grupo de teste/);
  assert.match(sent[0][1].text, new RegExp(group.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')));
});

test('/idgrupo bloqueia participantes que não são administradores', async () => {
  const group = '120363000000000102@g.us';
  const member = '5511888888888@s.whatsapp.net';
  const sent = [];
  const sock = {
    async groupMetadata() {
      return { subject: 'Grupo restrito', participants: [{ id: member, admin: null }] };
    },
    async sendMessage(...args) { sent.push(args); },
  };
  const msg = { key: { remoteJid: group, participant: member }, message: {} };

  await handleIdGrupo(sock, msg, group);

  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /Apenas admins podem usar/);
  assert.doesNotMatch(sent[0][1].text, /120363000000000102@g\\.us/);
});

test('/idgrupo permite o ADM supremo pelo identificador PN mesmo quando a mensagem chega como LID', async () => {
  const group = '120363000000000103@g.us';
  const owner = '5565993354137@s.whatsapp.net';
  const ownerLid = '123456789012345@lid';
  const sent = [];
  const sock = {
    async groupMetadata() {
      return { subject: "Grupo do qual o proprietário não é admin", participants: [] };
    },
    async sendMessage(...args) { sent.push(args); },
  };
  const msg = {
    key: {
      remoteJid: group,
      participant: ownerLid,
      senderPn: owner,
      senderLid: ownerLid,
      participantLid: ownerLid,
    },
    message: {},
  };

  await handleIdGrupo(sock, msg, group);

  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /IDENTIFICAÇÃO DO GRUPO/);
  assert.ok(sent[0][1].text.includes(group));
});

test('/idgrupo actualiza a metadata antes de rejeitar um administrador por cache antigo', async () => {
  const group = '120363000000000104@g.us';
  const admin = '5511999999999@s.whatsapp.net';
  const sent = [];
  const cache = global._groupMetadataCache || (global._groupMetadataCache = new Map());
  const previous = cache.get(group);
  let metadataCalls = 0;

  cache.set(group, {
    meta: { subject: 'Metadata antiga', participants: [{ id: admin, admin: null }] },
    fetchedAt: Date.now(),
  });

  const sock = {
    async groupMetadata(jid) {
      metadataCalls += 1;
      assert.equal(jid, group);
      return { subject: 'Grupo actualizado', participants: [{ id: admin, admin: 'admin' }] };
    },
    async sendMessage(...args) { sent.push(args); },
  };
  const msg = { key: { remoteJid: group, participant: admin }, message: {} };

  try {
    await handleIdGrupo(sock, msg, group);
    assert.equal(metadataCalls, 1);
    assert.equal(sent.length, 1);
    assert.match(sent[0][1].text, /IDENTIFICAÇÃO DO GRUPO/);
    assert.match(sent[0][1].text, /Grupo actualizado/);
  } finally {
    if (previous) cache.set(group, previous);
    else cache.delete(group);
  }
});

test('/idgrupo não funciona em conversa privada', async () => {
  const jid = '5511999999999@s.whatsapp.net';
  const sent = [];
  const sock = { async sendMessage(...args) { sent.push(args); } };
  const msg = { key: { remoteJid: jid }, message: {} };

  await handleIdGrupo(sock, msg, jid);

  assert.equal(sent.length, 1);
  assert.match(sent[0][1].text, /só pode ser usado dentro de um grupo/);
});
