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


test('/permlink reconhece o prefixo personalizado ao extrair o domínio', async () => {
  const GrupoConfig = require('../../../src/models/GrupoConfig');
  const { setGroupPrefix } = require('../../../src/utils/prefixos');
  const grupo = '120363000000099994@g.us';
  const admin = '5565999000094@s.whatsapp.net';
  const sock = criarSocketAdmin(grupo, admin);
  const originalFindOne = GrupoConfig.findOne;
  const originalUpdate = GrupoConfig.findOneAndUpdate;
  const updates = [];
  const msg = {
    key: { remoteJid: grupo, participant: admin, id: 'permlink-custom-prefix' },
  };

  GrupoConfig.findOne = () => ({ lean: async () => ({ linksPermitidos: [] }) });
  GrupoConfig.findOneAndUpdate = async (...args) => { updates.push(args); return {}; };

  try {
    await setGroupPrefix(grupo, '$');
    await handlePermLink(sock, msg, { conversation: '$permlink example.com' }, grupo);

    const whitelistUpdate = updates.find(([, update]) => update.$addToSet?.linksPermitidos);
    assert.ok(whitelistUpdate, 'o domínio deve ser persistido, não tratado como parte do comando');
    assert.equal(whitelistUpdate[1].$addToSet.linksPermitidos, 'example.com');
    assert.match(sock.enviados.at(-1)[1].text, /example\.com.*lista branca/s);
  } finally {
    await setGroupPrefix(grupo, '!');
    GrupoConfig.findOne = originalFindOne;
    GrupoConfig.findOneAndUpdate = originalUpdate;
  }
});


test('listlinkbranco mostra o prefixo ativo nos exemplos da lista vazia', async () => {
  const GrupoConfig = require('../../../src/models/GrupoConfig');
  const { handleListLinkBranco } = require('../../../src/handlers/grupo/seguranca');
  const grupo = '120363000000099995@g.us';
  const admin = '5565999000095@s.whatsapp.net';
  const sock = criarSocketAdmin(grupo, admin);
  const originalFindOne = GrupoConfig.findOne;
  GrupoConfig.findOne = () => ({ lean: async () => ({ linksPermitidos: [] }) });

  try {
    await handleListLinkBranco(sock, {
      key: { remoteJid: grupo, participant: admin },
    }, grupo, '$');
    assert.match(sock.enviados[0][1].text, /\$permlink youtube\.com/);
  } finally {
    GrupoConfig.findOne = originalFindOne;
  }
});
