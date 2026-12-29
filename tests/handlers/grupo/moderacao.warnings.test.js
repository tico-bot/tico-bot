'use strict';

const test = require('node:test');
const { normalizarTextoFormatado } = require('../../helpers/texto-formatado');
const assert = require('node:assert/strict');
const { assertLinhaCompacta } = require('../../helpers/cabecalho-cartao');
const Usuario = require('../../../src/models/Usuario');
const LidMapping = require('../../../src/models/LidMapping');
const { envolverSocketTico } = require('../../../src/handlers/diversao/tico-ui');
const {
  handleReportar,
  handleRemoverReporte,
  handleLimparWarns,
} = require('../../../src/handlers/grupo/moderacao');

const group = '120363222222222222@g.us';
const admin = '5511888888888@s.whatsapp.net';
const adminLid = '123456789012345@lid';
const target = '5511999999999@s.whatsapp.net';
const bot = '5511777777777@s.whatsapp.net';
const groupKey = group.replace(/\./g, '_');

function queryResult(value) {
  return { lean: async () => value };
}

function mockModels(t, {
  findOne = null,
  findOneAndUpdate = async () => null,
  updateOne = async () => ({ modifiedCount: 1 }),
  updateMany = async () => ({ modifiedCount: 1 }),
} = {}) {
  const originals = {
    usuarioFindOne: Usuario.findOne,
    usuarioFindOneAndUpdate: Usuario.findOneAndUpdate,
    usuarioUpdateOne: Usuario.updateOne,
    usuarioUpdateMany: Usuario.updateMany,
    lidFindOne: LidMapping.findOne,
    lidFind: LidMapping.find,
  };

  Usuario.findOne = () => queryResult(typeof findOne === 'function' ? findOne() : findOne);
  Usuario.findOneAndUpdate = findOneAndUpdate;
  Usuario.updateOne = updateOne;
  Usuario.updateMany = updateMany;
  LidMapping.findOne = () => queryResult(null);
  LidMapping.find = () => ({ select() { return this; }, lean: async () => [] });

  t.after(() => {
    Usuario.findOne = originals.usuarioFindOne;
    Usuario.findOneAndUpdate = originals.usuarioFindOneAndUpdate;
    Usuario.updateOne = originals.usuarioUpdateOne;
    Usuario.updateMany = originals.usuarioUpdateMany;
    LidMapping.findOne = originals.lidFindOne;
    LidMapping.find = originals.lidFind;
  });
}

function assertCabecalhoModeracao(texto, titulo) {
  assertLinhaCompacta(texto, '┏━ ' + titulo + ' ━┓');
}

function makeHarness({ sender = admin, senderPn = null, command = '', targetJid = target } = {}) {
  global._groupMetadataCache?.delete(group);
  const replies = [];
  const sock = {
    async groupMetadata() {
      return {
        participants: [
          { id: admin, lid: adminLid, admin: 'admin' },
          { id: target, admin: null },
        ],
      };
    },
    async sendMessage(_jid, payload) { replies.push(payload); },
    async groupParticipantsUpdate() {},
  };
  const msg = {
    key: {
      remoteJid: group,
      participant: sender,
      ...(senderPn ? { participantPn: senderPn } : {}),
    },
    message: {},
  };
  const content = {
    extendedTextMessage: {
      text: command,
      contextInfo: { mentionedJid: [targetJid] },
    },
  };
  // Replica o router: os handlers recebem o socket com o formatador global.
  return { sock: envolverSocketTico(sock), msg, content, replies };
}

test('ADM pode usar /reportar em outro membro', async t => {
  let increment = null;
  mockModels(t, {
    findOne: null,
    findOneAndUpdate: async (filter, update, options) => {
      increment = { filter, update, options };
      return { warnings: { [groupKey]: 1 } };
    },
  });
  const h = makeHarness({ command: '/reportar @5511999999999' });

  await handleReportar(h.sock, h.msg, h.content, group, {}, bot);

  assert.deepEqual(increment.update, { $inc: { ['warnings.' + groupKey]: 1 } });
  assertCabecalhoModeracao(h.replies.at(-1).text, '⚠️ PRIMEIRA ADVERTÊNCIA');
});

test('ADM não consegue reportar a si mesmo mesmo quando a mensagem chega como LID', async t => {
  let incremented = false;
  mockModels(t, {
    findOne: null,
    findOneAndUpdate: async () => { incremented = true; return null; },
  });
  const h = makeHarness({
    sender: adminLid,
    senderPn: admin,
    command: '/reportar @5511888888888',
    targetJid: admin,
  });

  await handleReportar(h.sock, h.msg, h.content, group, {}, bot);

  assert.equal(incremented, false);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /não pode se reportar/);
});

test('ADM pode usar /rmreporte em outro membro', async t => {
  let update = null;
  mockModels(t, {
    findOne: { idWhatsApp: target, warnings: { [groupKey]: 2 } },
    updateOne: async (...args) => { update = args; return { modifiedCount: 1 }; },
  });
  const h = makeHarness({ command: '/rmreporte @5511999999999' });

  await handleRemoverReporte(h.sock, h.msg, h.content, group, {}, bot);

  assert.deepEqual(update[1], { $set: { ['warnings.' + groupKey]: 1 } });
  assertCabecalhoModeracao(h.replies.at(-1).text, '✅ ADVERTÊNCIA REMOVIDA');
});

test('ADM não consegue remover a própria advertência usando /rmreporte', async t => {
  let updated = false;
  mockModels(t, {
    findOne: { idWhatsApp: admin, warnings: { [groupKey]: 2 } },
    updateOne: async () => { updated = true; return { modifiedCount: 1 }; },
  });
  const h = makeHarness({
    sender: adminLid,
    senderPn: admin,
    command: '/rmreporte @5511888888888',
    targetJid: admin,
  });

  await handleRemoverReporte(h.sock, h.msg, h.content, group, {}, bot);

  assert.equal(updated, false);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /não pode remover suas próprias advertências/);
});

test('ADM pode usar /limparwarns em outro membro', async t => {
  let update = null;
  mockModels(t, {
    findOne: { idWhatsApp: target, warnings: { [groupKey]: 2 } },
    updateOne: async (...args) => { update = args; return { modifiedCount: 1 }; },
  });
  const h = makeHarness({ command: '/limparwarns @5511999999999' });

  await handleLimparWarns(h.sock, h.msg, h.content, group, bot);

  assert.deepEqual(update[1], { $unset: { ['warnings.' + groupKey]: '' } });
  assertCabecalhoModeracao(h.replies.at(-1).text, '🧹 ADVERTÊNCIAS ZERADAS');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /foram totalmente zeradas/);
});

test('ADM não consegue limpar as próprias advertências individualmente', async t => {
  let updated = false;
  mockModels(t, {
    findOne: { idWhatsApp: admin, warnings: { [groupKey]: 2 } },
    updateOne: async () => { updated = true; return { modifiedCount: 1 }; },
  });
  const h = makeHarness({
    sender: adminLid,
    senderPn: admin,
    command: '/limparwarns @5511888888888',
    targetJid: admin,
  });

  await handleLimparWarns(h.sock, h.msg, h.content, group, bot);

  assert.equal(updated, false);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /não pode limpar suas próprias advertências/);
});

test('limparwarns @all preserva advertências do próprio administrador', async t => {
  let update = null;
  mockModels(t, {
    updateMany: async (...args) => { update = args; return { modifiedCount: 4 }; },
  });
  const h = makeHarness({
    sender: adminLid,
    senderPn: admin,
    command: '/limparwarns @all',
    targetJid: target,
  });
  h.content.extendedTextMessage.contextInfo.mentionedJid = [];

  await handleLimparWarns(h.sock, h.msg, h.content, group, bot);

  assert.deepEqual(update[0], {
    ['warnings.' + groupKey]: { $exists: true },
    idWhatsApp: { $nin: [adminLid, admin] },
  });
  assertCabecalhoModeracao(h.replies.at(-1).text, '🧹 ADVERTÊNCIAS ZERADAS');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /As suas foram preservadas/);
});

test('segunda advertência utiliza o cabeçalho compacto aprovado', async t => {
  mockModels(t, {
    findOne: null,
    findOneAndUpdate: async () => ({ warnings: { [groupKey]: 2 } }),
  });
  const h = makeHarness({ command: '/reportar @5511999999999' });

  await handleReportar(h.sock, h.msg, h.content, group, {}, bot);

  assertCabecalhoModeracao(h.replies.at(-1).text, '⚠️ SEGUNDA ADVERTÊNCIA');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /2\/3/u);
});

test('terceira advertência confirmada usa o cabeçalho de participante removido', async t => {
  mockModels(t, {
    findOne: null,
    findOneAndUpdate: async () => ({ warnings: { [groupKey]: 3 } }),
  });
  const h = makeHarness({ command: '/reportar @5511999999999' });
  h.sock.groupParticipantsUpdate = async (_jid, targets) => targets.map(target => ({ jid: target, status: '200' }));

  await handleReportar(h.sock, h.msg, h.content, group, {}, bot);

  assertCabecalhoModeracao(h.replies.at(-1).text, '🚫 PARTICIPANTE REMOVIDO');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /3 advertências acumuladas/u);
});

test('falha ao remover na terceira advertência é identificada sem anunciar remoção', async t => {
  mockModels(t, {
    findOne: null,
    findOneAndUpdate: async () => ({ warnings: { [groupKey]: 3 } }),
  });
  const h = makeHarness({ command: '/reportar @5511999999999' });
  h.sock.groupParticipantsUpdate = async () => { throw new Error('permissão insuficiente'); };

  await handleReportar(h.sock, h.msg, h.content, group, {}, bot);

  assertCabecalhoModeracao(h.replies.at(-1).text, '⚠️ FALHA NA REMOÇÃO');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /precisa ser administrador/u);
  assert.doesNotMatch(normalizarTextoFormatado(h.replies.at(-1).text), /PARTICIPANTE REMOVIDO/u);
});

test('ajuda de /reportar utiliza o cabeçalho compacto oficial', async t => {
  mockModels(t, { findOne: null });
  const h = makeHarness({ command: '/reportar' });
  h.content.extendedTextMessage.contextInfo.mentionedJid = [];

  await handleReportar(h.sock, h.msg, h.content, group, {}, bot);

  assertCabecalhoModeracao(h.replies.at(-1).text, '⚠️ ADVERTIR PARTICIPANTE');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /COMO USAR/u);
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /Ao acumular três advertências/u);
});

test('ajuda de /rmreporte utiliza o cabeçalho compacto oficial', async t => {
  mockModels(t, { findOne: null });
  const h = makeHarness({ command: '/rmreporte' });
  h.content.extendedTextMessage.contextInfo.mentionedJid = [];

  await handleRemoverReporte(h.sock, h.msg, h.content, group, {}, bot);

  assertCabecalhoModeracao(h.replies.at(-1).text, '↩️ REMOVER ADVERTÊNCIA');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /COMO USAR/u);
});

test('consulta sem advertências utiliza o cabeçalho aprovado', async t => {
  mockModels(t, { findOne: { idWhatsApp: target, warnings: {} } });
  const h = makeHarness({ command: '/rmreporte @5511999999999' });

  await handleRemoverReporte(h.sock, h.msg, h.content, group, {}, bot);

  assertCabecalhoModeracao(h.replies.at(-1).text, '✅ SEM ADVERTÊNCIAS');
});

test('ajuda de /limparwarns utiliza o cabeçalho compacto oficial', async t => {
  mockModels(t, { findOne: null });
  const h = makeHarness({ command: '/limparwarns' });
  h.content.extendedTextMessage.contextInfo.mentionedJid = [];

  await handleLimparWarns(h.sock, h.msg, h.content, group, bot);

  assertCabecalhoModeracao(h.replies.at(-1).text, '🧹 LIMPAR ADVERTÊNCIAS');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /@all/u);
});

test('status 403 ou confirmação de outro participante não apaga a terceira advertência', async t => {
  let limpezas = 0;
  mockModels(t, {
    findOneAndUpdate: async () => ({ warnings: { [groupKey]: 3 } }),
    updateOne: async () => { limpezas++; return { modifiedCount: 1 }; },
  });
  for (const response of [{ jid: target, status: '403' }, { jid: '5511000000043@s.whatsapp.net', status: '200' }]) {
    const h = makeHarness({ command: '/reportar @5511999999999' });
    h.sock.groupParticipantsUpdate = async () => [response];
    await handleReportar(h.sock, h.msg, h.content, group, {}, bot);
    assert.equal(h.replies.some(reply => /PARTICIPANTE REMOVIDO/u.test(normalizarTextoFormatado(reply.text || ''))), false);
    assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /advertências permanecem registradas/u);
  }
  assert.equal(limpezas, 0);
});


test('reportar e figurinha bloqueada compartilham a sequência de advertências do grupo', async t => {
  const GrupoConfig = require('../../../src/models/GrupoConfig');
  const { aplicarConsequenciaFigurinha } = require('../../../src/handlers/grupo/figurinha-consequencia');
  let total = 0;
  let removido = 0;
  mockModels(t, {
    findOne: () => ({ idWhatsApp: target, warnings: { [groupKey]: total } }),
    findOneAndUpdate: async (filter, update) => {
      assert.equal(filter.idWhatsApp, target);
      total += update.$inc['warnings.' + groupKey];
      return { warnings: { [groupKey]: total } };
    },
    updateOne: async (filter, update) => {
      assert.equal(filter.idWhatsApp, target);
      assert.deepEqual(update, { $unset: { ['warnings.' + groupKey]: '' } });
      total = 0;
      return { modifiedCount: 1 };
    },
  });
  const originalConfig = GrupoConfig.findOne;
  GrupoConfig.findOne = () => ({ select() { return this; }, lean: async () => null });
  t.after(() => { GrupoConfig.findOne = originalConfig; });
  const h = makeHarness({ command: '/reportar @5511999999999' });
  h.sock.groupParticipantsUpdate = async (_jid, targets) => {
    removido++;
    return targets.map(id => ({ jid: id, status: '200' }));
  };

  await handleReportar(h.sock, h.msg, h.content, group, {}, bot);
  assert.equal(total, 1);
  assertCabecalhoModeracao(h.replies.at(-1).text, '⚠️ PRIMEIRA ADVERTÊNCIA');
  const sticker = { key: { remoteJid: group, participant: target, id: 'sticker-1' }, pushName: 'Teste' };
  const resultado = await aplicarConsequenciaFigurinha(h.sock, sticker, group);
  assert.equal(resultado.advertencias, 2);
  assert.equal(total, 2);
  assert.equal(removido, 0);
  assertCabecalhoModeracao(h.replies.at(-1).text, '⚠️ SEGUNDA ADVERTÊNCIA');
  assert.match(normalizarTextoFormatado(h.replies.at(-1).text), /2\/3/u);
  await handleReportar(h.sock, h.msg, h.content, group, {}, bot);
  assert.equal(removido, 1);
  assert.equal(total, 0);
  assertCabecalhoModeracao(h.replies.at(-1).text, '🚫 PARTICIPANTE REMOVIDO');
});
