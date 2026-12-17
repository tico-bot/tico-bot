'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Usuario = require('../../../src/models/Usuario');
const LidMapping = require('../../../src/models/LidMapping');
const { envolverSocketTico } = require('../../../src/handlers/diversao/tico-ui');
const { handleIdGrupo, handleAdvertencia, handleRanking } = require('../../../src/handlers/grupo/info');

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
    assert.match(sent[0][1].text, /🆔 ID DO GRUPO/);
    assert.ok(sent[0][1].text.includes(group));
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
    assert.match(sent[0][1].text, /🆔 ID DO GRUPO/);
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
    assert.match(sent[0][1].text, /^┏━ ⚠️ SUAS ADVERTÊNCIAS ━┓/u);
    assert.match(sent[0][1].text, /2\/3/u);
    assert.doesNotMatch(sent[0][1].text, /𖦹|⭒/u);
  } finally {
    Usuario.findOne = originalFindOne;
  }
});

test('/rankmsg remove percentagens, evita molduras duplicadas e mantém o estado vazio compacto', async () => {
  const jid = '120363000000000106@g.us';
  const sender = '5511999999999@s.whatsapp.net';
  const segundo = '5511888888888@s.whatsapp.net';
  const terceiro = '5511777777777@s.whatsapp.net';
  const quarto = '5511666666666@s.whatsapp.net';
  const quinto = '5511555555555@s.whatsapp.net';
  const sexto = '5511444444444@s.whatsapp.net';
  const outroGrupo = '120363000000000999@g.us';
  const usuarioDeOutroGrupo = '5511333333333@s.whatsapp.net';
  const contadores = new Map([
    [`${jid}|${sender}`, 3],
    [`${jid}|${segundo}`, 2],
    [`${jid}|${terceiro}`, 2],
    [`${jid}|${quarto}`, 1],
    [`${jid}|${quinto}`, 1],
    [`${jid}|${sexto}`, 1],
    [`${outroGrupo}|${usuarioDeOutroGrupo}`, 999],
  ]);
  const sent = [];
  const sock = {
    async sendMessage(...args) { sent.push(args); },
    async groupMetadata() {
      return { participants: [sender, segundo, terceiro, quarto, quinto, sexto].map(id => ({ id })) };
    },
  };
  const msg = { key: { remoteJid: jid, participant: sender }, message: {} };

  await handleRanking(sock, msg, jid, contadores, { [sender]: 'caue', [segundo]: 'Bella', [terceiro]: 'wendel', [quarto]: 'Gabrolas', [quinto]: 'Dany', [sexto]: 'Felipe', [usuarioDeOutroGrupo]: 'Pessoa de outro grupo' });
  await handleRanking(sock, msg, jid, new Map(), {});

  assert.equal(sent.length, 2);
  for (const call of sent) {
    const linhas = call[1].text.split('\n');
    const cabecalho = '┏━ 📊 RANK DE MENSAGENS━┓';
    assert.equal(linhas[0], cabecalho);
    assert.equal(linhas.filter(linha => linha === cabecalho).length, 1);
    assert.ok(linhas.slice(1).every(linha => linha === '┋' || (linha.startsWith('┋') && !linha.startsWith('┋┋'))));
    assert.doesNotMatch(call[1].text, /𖦹|⭒|%/u);
    assert.doesNotMatch(call[1].text, /^┋(?:•\s+┋|✧\s+┋|✦\s+┏━)/mu);
  }
  assert.match(sent[0][1].text, /3 msgs/u);
  assert.match(sent[0][1].text, /2 msgs/u);
  assert.match(sent[0][1].text, /1 msg\b/u);
  assert.ok(sent[0][1].text.includes('┋4️⃣ *Gabrolas*'));
  assert.ok(sent[0][1].text.includes('┋5️⃣ *Dany*'));
  assert.ok(sent[0][1].text.includes('┋6️⃣ *Felipe*'));
  assert.doesNotMatch(sent[0][1].text, /Pessoa de outro grupo/u);
  assert.ok(sent[0][1].text.includes('┋💬 Total: *10* mensagens'));
  assert.equal(sent[0][1].text.split('\n')[0], '┏━ 📊 RANK DE MENSAGENS━┓');
  assert.match(sent[1][1].text, /Nenhuma mensagem registrada/u);
});

test('/rankmsg ignora a decoração global, une PN/LID e mantém contagens isoladas por grupo', async () => {
  const jid = '120363000000000106@g.us';
  const sender = '5511999999999@s.whatsapp.net';
  const senderLid = '123456789012345@lid';
  const segundo = '5511888888888@s.whatsapp.net';
  const terceiro = '5511777777777@s.whatsapp.net';
  const quarto = '5511666666666@s.whatsapp.net';
  const quinto = '5511555555555@s.whatsapp.net';
  const sexto = '5511444444444@s.whatsapp.net';
  const outroGrupo = '120363000000000999@g.us';
  const usuarioDeOutroGrupo = '5511333333333@s.whatsapp.net';
  const contadores = new Map([
    [jid + '|' + sender, 56],
    [jid + '|' + senderLid, 1],
    [jid + '|' + segundo, 3],
    [jid + '|' + terceiro, 2],
    [jid + '|' + quarto, 1],
    [jid + '|' + quinto, 1],
    [jid + '|' + sexto, 1],
    [outroGrupo + '|' + sender, 999],
    [outroGrupo + '|' + usuarioDeOutroGrupo, 9999],
  ]);
  const originalFind = LidMapping.find;
  const sent = [];
  const sock = envolverSocketTico({
    async sendMessage(...args) { sent.push(args); },
    async groupMetadata() {
      return {
        participants: [
          { id: senderLid, pn: sender, lid: senderLid },
          { id: segundo },
          { id: terceiro },
          { id: quarto },
          { id: quinto },
          { id: sexto },
        ],
      };
    },
  });
  const msg = { key: { remoteJid: jid, participant: sender }, message: {} };

  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [{ lid: senderLid, pn: sender }],
  });

  try {
    await handleRanking(sock, msg, jid, contadores, {
      [sender]: 'Felipe',
      [segundo]: 'Bella',
      [terceiro]: 'wendel',
      [quarto]: 'Gabrolas',
      [quinto]: 'Dany',
      [sexto]: 'Caue',
      [usuarioDeOutroGrupo]: 'Pessoa de outro grupo',
    });

    assert.equal(sent.length, 1);
    const texto = sent[0][1].text;
    const linhas = texto.split('\n');
    assert.equal(linhas[0], '┏━ 📊 RANK DE MENSAGENS━┓');
    assert.equal((texto.match(/\*Felipe\*/g) || []).length, 1);
    assert.ok(texto.includes('┋🥇 *Felipe*'));
    assert.ok(texto.includes('┋██████████ 57 msgs'));
    assert.ok(texto.includes('┋💬 Total: *65* mensagens'));
    assert.ok(texto.includes('┋👥 Participantes no ranking: *6*'));
    assert.doesNotMatch(texto, /┏┉|┗┉|┋•|Pessoa de outro grupo|9999|999 msgs|𖦹|⭒/u);
    assert.ok(linhas.slice(1).every(linha => linha === '┋' || (linha.startsWith('┋') && !linha.startsWith('┋┋'))));
  } finally {
    LidMapping.find = originalFind;
  }
});

test('/rankmsg oculta ex-membros e mantém apenas participantes atuais', async () => {
  const jid = '120363000000000108@g.us';
  const membroAtual = '5511999999999@s.whatsapp.net';
  const membroAtualLid = '123456789012345@lid';
  const exMembro = '5511888888888@s.whatsapp.net';
  const originalFind = LidMapping.find;
  const sent = [];
  const sock = envolverSocketTico({
    async sendMessage(...args) { sent.push(args); },
    async groupMetadata(groupJid) {
      assert.equal(groupJid, jid);
      return {
        participants: [{ id: membroAtualLid, pn: membroAtual, lid: membroAtualLid }],
      };
    },
  });
  const msg = { key: { remoteJid: jid, participant: membroAtual }, message: {} };
  const contadores = new Map([
    [jid + '|' + membroAtual, 56],
    [jid + '|' + membroAtualLid, 1],
    [jid + '|' + exMembro, 400],
  ]);

  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [{ lid: membroAtualLid, pn: membroAtual }],
  });

  try {
    await handleRanking(sock, msg, jid, contadores, {
      [membroAtual]: 'Felipe',
      [exMembro]: 'Pessoa que saiu',
    });

    assert.equal(sent.length, 1);
    const texto = sent[0][1].text;
    assert.ok(texto.includes('┋🥇 *Felipe*'));
    assert.ok(texto.includes('┋██████████ 57 msgs'));
    assert.ok(texto.includes('┋💬 Total: *57* mensagens'));
    assert.ok(texto.includes('┋👥 Participantes no ranking: *1*'));
    assert.doesNotMatch(texto, /Pessoa que saiu|400 msgs|457 mensagens/u);
  } finally {
    LidMapping.find = originalFind;
  }
});

test('/rankmsg recupera vínculos PN/LID pela metadata quando o Mongo não tem o mapeamento', async () => {
  const jid = '120363000000000107@g.us';
  const sender = '5511999999999@s.whatsapp.net';
  const senderLid = '123456789012345@lid';
  const outroGrupo = '120363000000000999@g.us';
  const originalFind = LidMapping.find;
  const metadataCache = global._groupMetadataCache || (global._groupMetadataCache = new Map());
  const metadataAnterior = metadataCache.get(jid);
  const sent = [];
  let metadataCalls = 0;
  const sock = envolverSocketTico({
    async sendMessage(...args) { sent.push(args); },
    async groupMetadata(groupJid) {
      metadataCalls += 1;
      assert.equal(groupJid, jid);
      return { participants: [{ id: senderLid, jid: sender, lid: senderLid, pn: sender }] };
    },
  });
  const msg = { key: { remoteJid: jid, participant: sender }, message: {} };
  const contadores = new Map([
    [jid + '|' + sender, 56],
    [jid + '|' + senderLid, 1],
    [outroGrupo + '|' + sender, 999],
  ]);

  metadataCache.delete(jid);
  LidMapping.find = () => ({ select() { return this; }, lean: async () => [] });

  try {
    await handleRanking(sock, msg, jid, contadores, { [sender]: 'Felipe' });
    assert.equal(metadataCalls, 1);
    assert.equal(sent.length, 1);
    assert.ok(sent[0][1].text.includes('┋🥇 *Felipe*'));
    assert.ok(sent[0][1].text.includes('┋██████████ 57 msgs'));
    assert.ok(sent[0][1].text.includes('┋💬 Total: *57* mensagens'));
    assert.ok(sent[0][1].text.includes('┋👥 Participantes no ranking: *1*'));
  } finally {
    LidMapping.find = originalFind;
    if (metadataAnterior) metadataCache.set(jid, metadataAnterior);
    else metadataCache.delete(jid);
  }
});
