'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handlePermLink } = require('../../../src/handlers/grupo/seguranca');

function criarSocketAdmin(grupo, adminJid) {
  const enviados = [];
  return {
    enviados,
    async groupMetadata(jid) {
      assert.equal(jid, grupo);
      return {
        participants: [{ id: adminJid, admin: 'admin' }],
      };
    },
    async sendMessage(...args) {
      enviados.push(args);
    },
  };
}

test('/permlink sem domínio exibe ajuda no padrão Tico e respeita o prefixo usado', async () => {
  const grupo = '120363000000099992@g.us';
  const admin = '5565999000092@s.whatsapp.net';
  const sock = criarSocketAdmin(grupo, admin);
  const msg = {
    key: {
      remoteJid: grupo,
      participant: admin,
      id: 'permlink-help-1',
    },
  };

  await handlePermLink(sock, msg, { conversation: '/permlink' }, grupo);

  assert.equal(sock.enviados.length, 1);
  const ajuda = sock.enviados[0][1].text;
  assert.match(ajuda, /🔥 Tico 🔥/);
  assert.match(ajuda, /\*PERMITIR UM DOMÍNIO\*/);
  assert.match(ajuda, /\/permlink <domínio>/);
  assert.match(ajuda, /\/permlink youtube\.com/);
  assert.match(ajuda, /\/rmpermlink <domínio>/);
  assert.match(ajuda, /\/listlinkbranco/);
  assert.ok(ajuda.includes('\n'), 'a resposta deve conter quebras de linha reais');
  assert.ok(!ajuda.includes('\\n'), 'a resposta não deve exibir \\n literalmente');
});

test('/permlink com domínio inválido explica o formato esperado', async () => {
  const grupo = '120363000000099993@g.us';
  const admin = '5565999000093@s.whatsapp.net';
  const sock = criarSocketAdmin(grupo, admin);
  const msg = {
    key: {
      remoteJid: grupo,
      participant: admin,
      id: 'permlink-invalid-1',
    },
  };

  await handlePermLink(sock, msg, { conversation: '!permlink dominio_invalido' }, grupo);

  assert.equal(sock.enviados.length, 1);
  const resposta = sock.enviados[0][1].text;
  assert.match(resposta, /🔥 Tico 🔥/);
  assert.match(resposta, /DOMÍNIO INVÁLIDO/);
  assert.match(resposta, /!permlink exemplo\.com/);
});
