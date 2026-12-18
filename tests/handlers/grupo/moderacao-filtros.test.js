'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  obterArgumentos,
  obterEstadoFiltro,
  CONTENT_FILTER_COMMANDS,
  getContentFilterDefinition,
} = require('../../../src/handlers/grupo/moderacao-filtros');

test('extrai opções do filtro com prefixos suportados', () => {
  assert.equal(obterArgumentos('!antivideo adv del', 'antivideo', '!'), 'adv del');
  assert.equal(obterArgumentos('/antilinkgp ban', 'antilinkgp', '/'), 'ban');
  assert.equal(obterArgumentos('!antipalavra', 'antipalavra', '!'), '');
});

test('Anti-Status usa apenas o comando /antistatus', () => {
  const filtro = getContentFilterDefinition('antistatus');
  assert.ok(CONTENT_FILTER_COMMANDS.includes('antistatus'));
  assert.equal(filtro?.activeField, 'antiStatusGrupoAtivo');
  assert.equal(getContentFilterDefinition('antistatusgrupo'), null);
  assert.equal(CONTENT_FILTER_COMMANDS.includes('antistatusgrupo'), false);
});

test('o Anti-Link de Grupos herda o estado do Anti-Link apenas antes de uma escolha explícita', () => {
  const filtro = { activeField: 'antiLinkGp', legacyActiveField: 'antiLink' };
  assert.deepEqual(obterEstadoFiltro({ antiLink: true, antiLinkGp: null }, filtro), {
    ativo: true,
    herdado: true,
  });
  assert.deepEqual(obterEstadoFiltro({ antiLink: true, antiLinkGp: false }, filtro), {
    ativo: false,
    herdado: false,
  });
  assert.deepEqual(obterEstadoFiltro({ antiLink: false, antiLinkGp: true }, filtro), {
    ativo: true,
    herdado: false,
  });
});

const GrupoConfig = require('../../../src/models/GrupoConfig');
const { handleModerationFilterConfig } = require('../../../src/handlers/grupo/moderacao-filtros');

test('configura o modo solicitado e consulta o estado sem subcomando', async () => {
  const originalFindOne = GrupoConfig.findOne;
  const originalUpdate = GrupoConfig.findOneAndUpdate;
  const group = '120363000000000099@g.us';
  const admin = '5511888888888@s.whatsapp.net';
  const atual = { antiLink: true, antiLinkMode: 'adv_del' };
  const updates = [];
  const messages = [];

  GrupoConfig.findOne = () => ({ lean: async () => ({ ...atual }) });
  GrupoConfig.findOneAndUpdate = async (_query, update) => {
    updates.push(update.$set);
    Object.assign(atual, update.$set);
    return atual;
  };

  const sock = {
    async groupMetadata() {
      return { participants: [{ id: admin, admin: 'admin' }] };
    },
    async sendMessage(_jid, payload) {
      messages.push(payload);
      return {};
    },
  };
  const msg = {
    key: { remoteJid: group, participant: admin },
    message: { conversation: '!antilink adv' },
  };
  const filtro = {
    command: 'antilink',
    title: 'Anti-Link',
    icone: '🔗',
    activeField: 'antiLink',
    modeField: 'antiLinkMode',
    defaultMode: 'adv_del',
  };

  try {
    await handleModerationFilterConfig(sock, msg, { conversation: '!antilink adv' }, group, filtro);
    assert.deepEqual(updates, [{ antiLinkMode: 'adv' }]);
    assert.match(messages[0].text, /Somente advertir/);

    messages.length = 0;
    await handleModerationFilterConfig(sock, msg, { conversation: '!antilink' }, group, filtro);
    assert.match(messages[0].text, /Estado: ✅ Ativado/);
    assert.match(messages[0].text, /Somente advertir/);
  } finally {
    GrupoConfig.findOne = originalFindOne;
    GrupoConfig.findOneAndUpdate = originalUpdate;
  }
});

test('Anti-Palavrão adiciona e remove palavras usando a lista do grupo', async () => {
  const GrupoConfig = require('../../../src/models/GrupoConfig');
  const { handleModerationFilterConfig, getContentFilterDefinition } = require('../../../src/handlers/grupo/moderacao-filtros');
  const originalFindOne = GrupoConfig.findOne;
  const originalUpdate = GrupoConfig.findOneAndUpdate;
  const group = '120363000000000077@g.us';
  const admin = '5511777777777@s.whatsapp.net';
  const current = { antiPalavraAtivo: false, antiPalavraMode: 'adv_del', antiPalavrasProibidas: [] };
  const messages = [];

  GrupoConfig.findOne = () => ({ lean: async () => ({ ...current, antiPalavrasProibidas: [...current.antiPalavrasProibidas] }) });
  GrupoConfig.findOneAndUpdate = async (_query, update) => {
    if (update.$addToSet?.antiPalavrasProibidas) current.antiPalavrasProibidas.push(update.$addToSet.antiPalavrasProibidas);
    if (update.$set?.antiPalavrasProibidas) current.antiPalavrasProibidas = update.$set.antiPalavrasProibidas;
    Object.assign(current, update.$set || {});
    return current;
  };

  const sock = {
    async groupMetadata() {
      return { participants: [{ id: admin, admin: 'admin' }] };
    },
    async sendMessage(_jid, payload) {
      messages.push(payload);
      return {};
    },
  };
  const filtro = getContentFilterDefinition('antipalavra');

  try {
    await handleModerationFilterConfig(sock, {
      key: { remoteJid: group, participant: admin },
      message: { conversation: '!antipalavra add palavrão' },
    }, { conversation: '!antipalavra add palavrão' }, group, filtro);
    assert.deepEqual(current.antiPalavrasProibidas, ['palavrao']);

    await handleModerationFilterConfig(sock, {
      key: { remoteJid: group, participant: admin },
      message: { conversation: '!antipalavra del palavrão' },
    }, { conversation: '!antipalavra del palavrão' }, group, filtro);
    assert.deepEqual(current.antiPalavrasProibidas, []);
    assert.match(messages.at(-1).text, /removida da lista/);
  } finally {
    GrupoConfig.findOne = originalFindOne;
    GrupoConfig.findOneAndUpdate = originalUpdate;
  }
});
