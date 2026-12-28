'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const LidMapping = require('../../../src/models/LidMapping');
const Usuario = require('../../../src/models/Usuario');
const Relacionamento = require('../../../src/models/Relacionamento');
const { handleRelacionamento, handleEuAceito, handleRespostaPedidoInterativa } = require('../../../src/handlers/relacionamento/index');

const senderLid = '104535947214891@lid';
const senderPn = '5561999999999@s.whatsapp.net';
const targetPn = '5511999999999@s.whatsapp.net';

function createMessage(group, participant, mentionedJid) {
  const text = '/namorar @' + mentionedJid.split('@')[0];
  const content = {
    extendedTextMessage: {
      text,
      contextInfo: { mentionedJid: [mentionedJid] },
    },
  };
  return {
    msg: { key: { remoteJid: group, participant }, message: content },
    content,
  };
}

test('avisa uma única vez quando outra pessoa clica em aceitar/recusar um pedido interativo', async t => {
  const originalLidFind = LidMapping.find;
  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [],
  });
  t.after(() => { LidMapping.find = originalLidFind; });

  const group = '120363000000000099@g.us';
  const alvo = '5511999999999@s.whatsapp.net';
  const curioso = '5511888888888@s.whatsapp.net';
  const token = '0123456789abcdef';
  const mensagens = [];
  const pedido = {
    tipo: 'namoro',
    jid: group,
    interactiveToken: token,
    avisosInterativos: new Set(),
    jidPedinte: '5561999999999@s.whatsapp.net',
    timer: setTimeout(() => {}, 60_000),
  };
  const pedidosPendentes = new Map([[alvo, pedido]]);
  const msg = {
    key: { remoteJid: group, participant: curioso },
    message: { conversation: '/euaceito ' + token },
  };
  const sock = {
    async sendMessage(_jid, payload) { mensagens.push(payload); },
  };
  const args = [sock, msg, group, curioso, 'accept', token, new Map(), pedidosPendentes, {}];

  try {
    await handleRespostaPedidoInterativa(...args);
    await handleRespostaPedidoInterativa(...args);
    assert.equal(mensagens.length, 1);
    assert.match(juntarContinuacoesVisuais(mensagens[0].text), /pedido|cupido|coração|marcado|votação/i);
    assert.equal(pedidosPendentes.get(alvo), pedido, 'o pedido continua pendente para a pessoa marcada');
  } finally {
    clearTimeout(pedido.timer);
  }
});

test('não permite namorar a si mesmo quando a mensagem chega como LID e a menção como PN', async () => {
  const group = '120363000000000001@g.us';
  global._groupMetadataCache?.delete(group);
  const replies = [];
  const sock = {
    async groupMetadata() {
      return {
        participants: [{ id: senderLid, lid: senderLid, pn: senderPn, admin: 'admin' }],
      };
    },
    async sendMessage(_jid, payload) { replies.push(payload); },
    getName() { return 'Rafa'; },
  };
  const { msg, content } = createMessage(group, senderLid, senderPn);
  const relacionamentos = new Map();
  const pedidosPendentes = new Map();

  await handleRelacionamento(
    sock, msg, content, group, 'Rafa', 'namoro',
    relacionamentos, pedidosPendentes, {}
  );

  assert.equal(pedidosPendentes.size, 0);
  assert.match(juntarContinuacoesVisuais(replies.at(-1).text), /Narcisista|Casamento consigo mesmo|Auto-sabotagem/i);
});

test('permite pedir casamento imediatamente ao par autorizado, mesmo com namoro recente', async t => {
  const group = '120363000000000003@g.us';
  const senderLid = '104535947214891@lid';
  const senderPn = '5514997282318@s.whatsapp.net';
  const targetPn = '5565993354137@s.whatsapp.net';
  global._groupMetadataCache?.delete(group);

  const originalLidFind = LidMapping.find;
  const originalUsuarioFindOne = Usuario.findOne;
  const originalUsuarioUpdateOne = Usuario.updateOne;
  const originalRelacionamentoUpdateOne = Relacionamento.updateOne;
  const originalStartSession = mongoose.startSession;
  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [],
  });
  Usuario.findOne = () => ({ lean: async () => null });
  Usuario.updateOne = async () => ({});
  Relacionamento.updateOne = async () => ({});
  mongoose.startSession = async () => ({
    async withTransaction(callback) { return callback(); },
    async endSession() {},
  });
  t.after(() => {
    LidMapping.find = originalLidFind;
    Usuario.findOne = originalUsuarioFindOne;
    Usuario.updateOne = originalUsuarioUpdateOne;
    Relacionamento.updateOne = originalRelacionamentoUpdateOne;
    mongoose.startSession = originalStartSession;
    global._groupMetadataCache?.delete(group);
  });

  const replies = [];
  const sock = {
    async groupMetadata() {
      return {
        participants: [
          { id: senderLid, lid: senderLid, pn: senderPn, admin: null },
          { id: targetPn, pn: targetPn, admin: null },
        ],
      };
    },
    async sendMessage(_jid, payload) { replies.push(payload); },
    getName(jid) { return jid === senderPn ? 'Mavi' : 'Felipe'; },
  };
  const { msg, content } = createMessage(group, senderLid, targetPn);
  const chave = [group, ...[senderLid, targetPn].sort()].join('|');
  const relacionamentos = new Map([[chave, {
    tipo: 'namoro',
    desde: Date.now() - 60 * 1000,
    jidA: senderLid,
    jidB: targetPn,
    idGrupo: group,
  }]]);
  const pedidosPendentes = new Map();
  t.after(() => {
    for (const pedido of pedidosPendentes.values()) {
      if (pedido.timer) clearTimeout(pedido.timer);
    }
    pedidosPendentes.clear();
  });

  await handleRelacionamento(
    sock, msg, content, group, 'Mavi', 'casamento',
    relacionamentos, pedidosPendentes, {}
  );

  assert.equal(pedidosPendentes.size, 1);
  assert.equal(pedidosPendentes.get(targetPn).casamentoImediatoAutorizado, true);
  assert.match(replies.at(-1).caption || replies.at(-1).text, /pedindo.*casamento/i);

  const mensagemAceite = {
    key: { remoteJid: group, participant: targetPn },
    pushName: 'Felipe',
    message: { conversation: '/euaceito' },
  };
  await handleEuAceito(
    sock, mensagemAceite, group, targetPn,
    relacionamentos, pedidosPendentes, {}
  );

  assert.equal(pedidosPendentes.size, 0);
  assert.equal(relacionamentos.get(chave).tipo, 'casamento');

  const imagensConfirmacao = ['casado.jpeg', 'imagemaceitarcasar.jpg'].map(nome =>
    path.resolve(__dirname, '..', '..', '..', 'Audio-Image', nome)
  );
  for (const imagem of imagensConfirmacao) {
    assert.ok(fs.existsSync(imagem), 'Imagem de confirmação deve existir: ' + imagem);
  }
  assert.ok(Buffer.isBuffer(replies.at(-1).image), 'a confirmação deve ser enviada como imagem');
  assert.ok(
    imagensConfirmacao.some(imagem => replies.at(-1).image.equals(fs.readFileSync(imagem))),
    'a confirmação deve usar uma das duas imagens de casamento'
  );
});

test('não libera casamento imediato quando apenas uma pessoa pertence ao par autorizado', async t => {
  const group = '120363000000000004@g.us';
  const senderPn = '5565993354137@s.whatsapp.net';
  const targetPn = '5531999999999@s.whatsapp.net';
  global._groupMetadataCache?.delete(group);

  const originalLidFind = LidMapping.find;
  const originalUsuarioFindOne = Usuario.findOne;
  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [],
  });
  Usuario.findOne = () => ({ lean: async () => null });
  t.after(() => {
    LidMapping.find = originalLidFind;
    Usuario.findOne = originalUsuarioFindOne;
    global._groupMetadataCache?.delete(group);
  });

  const replies = [];
  const sock = {
    async groupMetadata() {
      return {
        participants: [
          { id: senderPn, pn: senderPn, admin: null },
          { id: targetPn, pn: targetPn, admin: null },
        ],
      };
    },
    async sendMessage(_jid, payload) { replies.push(payload); },
    getName() { return 'Participante'; },
  };
  const { msg, content } = createMessage(group, senderPn, targetPn);
  const chave = [group, ...[senderPn, targetPn].sort()].join('|');
  const relacionamentos = new Map([[chave, {
    tipo: 'namoro',
    desde: Date.now() - 60 * 1000,
    jidA: senderPn,
    jidB: targetPn,
    idGrupo: group,
  }]]);
  const pedidosPendentes = new Map();

  await handleRelacionamento(
    sock, msg, content, group, 'Participante', 'casamento',
    relacionamentos, pedidosPendentes, {}
  );

  assert.equal(pedidosPendentes.size, 0);
  assert.match(juntarContinuacoesVisuais(replies.at(-1).text), /3 dias completos/i);
});

test('não confunde duas pessoas distintas mesmo com vínculo PN/LID antigo incorreto e nomes iguais', async t => {
  const group = '120363000000000002@g.us';
  global._groupMetadataCache?.delete(group);

  const originalLidFindOne = LidMapping.findOne;
  const originalLidFind = LidMapping.find;
  const originalUsuarioFindOne = Usuario.findOne;
  // Simula um vínculo antigo incorreto entre o LID do remetente e o PN do alvo.
  LidMapping.findOne = () => ({
    lean: async () => ({ lid: senderLid, pn: targetPn }),
  });
  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [{ lid: senderLid, pn: targetPn }],
  });
  Usuario.findOne = () => ({ lean: async () => null });
  t.after(() => {
    LidMapping.findOne = originalLidFindOne;
    LidMapping.find = originalLidFind;
    Usuario.findOne = originalUsuarioFindOne;
  });

  const replies = [];
  const sock = {
    async groupMetadata() {
      return {
        participants: [
          { id: senderLid, lid: senderLid, pn: senderPn, admin: 'admin' },
          { id: targetPn, pn: targetPn, admin: null },
        ],
      };
    },
    async sendMessage(_jid, payload) { replies.push(payload); },
    getName(jid) { return jid === targetPn ? 'Rafa' : null; },
  };
  const { msg, content } = createMessage(group, senderLid, targetPn);
  const pedidosPendentes = new Map();
  t.after(() => {
    for (const request of pedidosPendentes.values()) {
      if (request.timer) clearTimeout(request.timer);
    }
    pedidosPendentes.clear();
  });

  await handleRelacionamento(
    sock, msg, content, group, 'Rafa', 'namoro',
    new Map(), pedidosPendentes, {}
  );

  assert.equal(pedidosPendentes.size, 1);
  const pedido = pedidosPendentes.get(targetPn);
  assert.ok(pedido);
  const resposta = replies.at(-1);
  const caption = resposta.caption || resposta.text;
  assert.ok(juntarContinuacoesVisuais(caption).includes('Rafa') && juntarContinuacoesVisuais(caption).includes('a pessoa marcada') && juntarContinuacoesVisuais(caption).includes('em namoro!'));
  assert.equal(caption.includes('Rafa está pedindo *Rafa*'), false);
});

test('usar !namorar sem mencionar alguém apresenta ajuda com cabeçalho compacto', async () => {
  const group = '120363000000000102@g.us';
  const sender = '5511999999999@s.whatsapp.net';
  const replies = [];
  const sock = {
    async sendMessage(_jid, payload) { replies.push(payload); },
  };
  const msg = {
    key: { remoteJid: group, participant: sender },
    message: { conversation: '!namorar' },
  };
  const content = {
    conversation: '!namorar',
    extendedTextMessage: {
      text: '!namorar',
      contextInfo: { mentionedJid: [] },
    },
  };

  await handleRelacionamento(
    sock, msg, content, group, 'Participante', 'namoro',
    new Map(), new Map(), {}
  );

  assert.equal(replies.length, 1);
  const texto = replies[0].text;
  const linhas = texto.split(/\r?\n/u);
  const stringWidth = require('string-width');
  assert.equal(linhas[0], '┏━ 📘 PEDIR ALGUÉM EM NAMORO ━┓');
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  assert.ok(juntarContinuacoesVisuais(texto).includes('┋• Faça um pedido de namoro a alguém do grupo. A pessoa poderá aceitar ou recusar.'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('┋✧ COMO USAR ✧'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('┋⟡ !namorar @pessoa'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('┋⟡ !namorar @fulano'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('┋• Marque a pessoa que receberá o pedido.'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('┋⟡ !euaceito'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('┋⟡ !eurecuso'));
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /⋆｡𖦹°⭒✦⭒°𖦹｡⋆/u);
});

test('usar /casar sem mencionar alguém apresenta ajuda com cabeçalho compacto', async () => {
  const group = '120363000000000101@g.us';
  const sender = '5511999999999@s.whatsapp.net';
  const replies = [];
  const sock = {
    async sendMessage(_jid, payload) { replies.push(payload); },
  };
  const msg = {
    key: { remoteJid: group, participant: sender },
    message: { extendedTextMessage: { text: '/casar' } },
  };
  const content = {
    extendedTextMessage: {
      text: '/casar',
      contextInfo: { mentionedJid: [] },
    },
  };

  await handleRelacionamento(
    sock, msg, content, group, 'Participante', 'casamento',
    new Map(), new Map(), {}
  );

  assert.equal(replies.length, 1);
  const texto = replies[0].text;
  const linhas = texto.split(/\r?\n/u);
  const stringWidth = require('string-width');
  assert.equal(linhas[0], '┏━ 📘 PEDIR ALGUÉM EM CASAMENTO ━┓');
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  assert.ok(juntarContinuacoesVisuais(texto).includes('┋⟡ /casar @pessoa'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('┋⟡ /casar @fulano'));
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /╔════════|🔥 Tico 🔥|RESPOSTA/u);
});
