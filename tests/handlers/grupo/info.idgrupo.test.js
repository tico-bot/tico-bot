'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const CarteiraGrupo = require('../../../src/models/CarteiraGrupo');
const Usuario = require('../../../src/models/Usuario');
const LidMapping = require('../../../src/models/LidMapping');
const { envolverSocketTico } = require('../../../src/handlers/diversao/tico-ui');
const { handleIdGrupo, handleAdvertencia, handleRankingAtividade } = require('../../../src/handlers/grupo/info');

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
  assert.equal(sent[0][1].text, [
    '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┓',
    '┋✦ 🆔 ID DO GRUPO ✦',
    '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┛',
    '┋• 👥 *Nome:* Grupo de teste',
    '┋✧ 📋 ID do grupo: ✧',
    '┋• ```' + group + '```',
    '┋',
    '┋• Use este identificador para localizar ou cadastrar o grupo.',
    '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join('\n'));
  assert.match(juntarContinuacoesVisuais(sent[0][1].text), /Grupo de teste/);
  assert.match(juntarContinuacoesVisuais(sent[0][1].text), new RegExp(group.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')));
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
  assert.match(juntarContinuacoesVisuais(sent[0][1].text), /Apenas admins podem usar/);
  assert.doesNotMatch(juntarContinuacoesVisuais(sent[0][1].text), /120363000000000102@g\\.us/);
});

test('/idgrupo permite o ADM supremo pelo identificador PN mesmo quando a mensagem chega como LID', async () => {
  const LidMapping = require('../../../src/models/LidMapping');
  const originalFind = LidMapping.find;
  const group = '120363000000000103@g.us';
  const owner = '5565993354137@s.whatsapp.net';
  const ownerLid = '123456789012345@lid';
  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [{
      lid: ownerLid,
      pn: owner,
      source: 'group_metadata',
      verifiedAt: new Date(),
    }],
  });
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

  try {
    await handleIdGrupo(sock, msg, group);

    assert.equal(sent.length, 1);
    assert.match(juntarContinuacoesVisuais(sent[0][1].text), /🆔 ID DO GRUPO/);
    assert.ok(juntarContinuacoesVisuais(sent[0][1].text).includes(group));
  } finally {
    LidMapping.find = originalFind;
  }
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
    assert.match(juntarContinuacoesVisuais(sent[0][1].text), /🆔 ID DO GRUPO/);
    assert.match(juntarContinuacoesVisuais(sent[0][1].text), /Grupo actualizado/);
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
  assert.match(juntarContinuacoesVisuais(sent[0][1].text), /só pode ser usado dentro de um grupo/);
});

test('/adv usa cabeçalho compacto ao mostrar advertências activas', async () => {
  const jid = '120363000000000105@g.us';
  const sender = '5511999999999@s.whatsapp.net';
  const groupKey = jid.replace(/\./g, '_');
  const originalFindOne = Usuario.findOne;
  const sent = [];
  Usuario.findOne = () => ({ lean: async () => ({ warnings: { [groupKey]: 2 } }) });
  const sock = { async sendMessage(...args) { sent.push(args); } };
  const msg = { key: { remoteJid: jid, participant: sender }, message: {} };

  try {
    await handleAdvertencia(sock, msg, jid);
    assert.equal(sent.length, 1);
    assert.match(juntarContinuacoesVisuais(sent[0][1].text), /^┏━ ⚠️ SUAS ADVERTÊNCIAS ━┓/u);
    assert.match(juntarContinuacoesVisuais(sent[0][1].text), /2\/3/u);
    assert.doesNotMatch(juntarContinuacoesVisuais(sent[0][1].text), /𖦹|⭒/u);
  } finally {
    Usuario.findOne = originalFindOne;
  }
});

test('/rankativo usa mensagens persistentes, une PN/LID e oculta ex-membros e outros grupos', async (t) => {
  const jid = '120363000000000109@g.us';
  const membroPn = '5511999999999@s.whatsapp.net';
  const membroLid = '123456789012345@lid';
  const segundoMembro = '5511777777777@s.whatsapp.net';
  const exMembro = '5511888888888@s.whatsapp.net';
  const outroGrupo = '120363000000000998@g.us';
  const originalFind = LidMapping.find;
  const sent = [];
  const sock = envolverSocketTico({
    async sendMessage(...args) { sent.push(args); },
    async groupMetadata(groupJid) {
      assert.equal(groupJid, jid);
      return {
        participants: [
          { id: membroPn, pn: membroPn, lid: membroLid },
          { id: segundoMembro },
        ],
      };
    },
  });
  t.mock.method(CarteiraGrupo, 'find', ({ idGrupo }) => {
    assert.equal(idGrupo, jid);
    return { select() { return this; }, lean: async () => [
      { idWhatsApp: membroPn, idGrupo: jid, mensagens: 100 },
      { idWhatsApp: membroLid, idGrupo: jid, mensagens: 90 },
      { idWhatsApp: segundoMembro, idGrupo: jid, mensagens: 60 },
      { idWhatsApp: exMembro, idGrupo: jid, mensagens: 999 },
      { idWhatsApp: membroPn, idGrupo: outroGrupo, mensagens: 9999 },
    ] };
  });
  const activity = new Map([
    [jid + '|' + membroPn, {
      messages: 50, commands: 10, stickers: 2, images: 3,
      videos: 1, audios: 0, documents: 1, interactions: 2, other: 0,
    }],
    [jid + '|' + membroLid, {
      messages: 0, commands: 1, stickers: 4, images: 0,
      videos: 0, audios: 1, documents: 0, interactions: 0, other: 0,
    }],
    [jid + '|' + segundoMembro, {
      messages: 20, commands: 2, stickers: 0, images: 0,
      videos: 0, audios: 0, documents: 0, interactions: 0, other: 0,
    }],
    [jid + '|' + exMembro, {
      messages: 0, commands: 999, stickers: 0, images: 0,
      videos: 0, audios: 0, documents: 0, interactions: 0, other: 0,
    }],
    [outroGrupo + '|' + membroPn, {
      messages: 9999, commands: 9999, stickers: 0, images: 0,
      videos: 0, audios: 0, documents: 0, interactions: 0, other: 0,
    }],
  ]);

  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [{ lid: membroLid, pn: membroPn }],
  });

  try {
    await handleRankingAtividade(sock, {
      key: { remoteJid: jid, participant: membroPn },
      message: {},
    }, jid, activity, {
      [membroPn]: 'Felipe',
      [segundoMembro]: 'Bella',
      [exMembro]: 'Pessoa que saiu',
    });

    assert.equal(sent.length, 1);
    const payload = sent[0][1];
    const texto = payload.text;
    assert.match(juntarContinuacoesVisuais(texto), /┏┉.*┓/u);
    assert.ok(juntarContinuacoesVisuais(texto).includes('┋✦ 📊 RANKING DE ATIVIDADE ✦'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('Felipe'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('Bella'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('100 mensagens'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('Atividades detalhadas: 75'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('60 mensagens'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('Mensagens contabilizadas: *160*'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('Atividades detalhadas: 75'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('60 mensagens'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('Mensagens contabilizadas: *160*'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('🤖 11 cmd'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('😄 6 fig'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('📈 RESUMO DOS 10 PRIMEIROS'));
    assert.ok(juntarContinuacoesVisuais(texto).includes('👥 Participantes no ranking: *2*'));
    assert.doesNotMatch(juntarContinuacoesVisuais(texto), /Pessoa que saiu|999|9999|457/);
    assert.deepEqual(payload.mentions, [membroPn, segundoMembro]);
  } finally {
    LidMapping.find = originalFind;
  }
});

test('/rankativo exibe aviso quando ainda não existem atividades', async (t) => {
  const jid = '120363000000000110@g.us';
  t.mock.method(CarteiraGrupo, 'find', () => ({ select() { return this; }, lean: async () => [] }));
  const sent = [];
  const sock = envolverSocketTico({
    async sendMessage(...args) { sent.push(args); },
  });

  sock.groupMetadata = async () => ({ participants: [] });
  await handleRankingAtividade(sock, { key: { remoteJid: jid }, message: {} }, jid, new Map(), {});

  assert.equal(sent.length, 1);
  assert.match(juntarContinuacoesVisuais(sent[0][1].text), /Ainda não existem atividades de membros atuais para exibir/u);
});
