'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const LidMapping = require('../../../src/models/LidMapping');
const Usuario = require('../../../src/models/Usuario');
const Relacionamento = require('../../../src/models/Relacionamento');
const { handleRespostaPedidoInterativa } = require('../../../src/handlers/relacionamento');
const { extractInteractiveCommand } = require('../../../src/services/tico-messages/interactive-commands');

test('mapeia o botão Native Flow de aceitar casamento para /euaceito com token', () => {
  const token = '0123456789abcdef';
  const message = {
    interactiveResponseMessage: {
      nativeFlowResponseMessage: {
        paramsJson: JSON.stringify({ id: 'tico:relationship:accept:' + token }),
      },
    },
  };

  assert.equal(extractInteractiveCommand(message), '/euaceito ' + token);
});

test('aceitar casamento pelo botão interativo converte o namoro e persiste o estado', async t => {
  const group = '120363000000000103@g.us';
  const pedinte = '5511888888888@s.whatsapp.net';
  const destinatario = '5511999999999@s.whatsapp.net';
  const token = '0123456789abcdef';
  const agora = Date.now();
  const inicioNamoro = agora - 4 * 24 * 60 * 60 * 1000;
  const key = [group, ...[pedinte, destinatario].sort()].join('|');
  const relacionamento = {
    tipo: 'namoro',
    jidA: pedinte,
    jidB: destinatario,
    idGrupo: group,
    desde: inicioNamoro,
    namoroDesde: inicioNamoro,
    casamentoDesde: null,
  };
  const pedido = {
    tipo: 'casamento',
    interactiveToken: token,
    avisosInterativos: new Set(),
    jidPedinte: pedinte,
    nomePedinte: 'Pedinte',
    jid: group,
    casamentoImediatoAutorizado: false,
    timer: setTimeout(() => {}, 60_000),
  };
  const relacionamentos = new Map([[key, relacionamento]]);
  const pedidosPendentes = new Map([[destinatario, pedido]]);
  const mensagens = [];
  let updatesUsuario = 0;
  let updatesRelacionamento = 0;

  const originals = {
    lidFind: LidMapping.find,
    usuarioFindOne: Usuario.findOne,
    usuarioUpdateOne: Usuario.updateOne,
    relacionamentoUpdateOne: Relacionamento.updateOne,
    startSession: mongoose.startSession,
  };

  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [],
  });
  Usuario.findOne = () => ({ lean: async () => null });
  Usuario.updateOne = async () => {
    updatesUsuario += 1;
    return {};
  };
  Relacionamento.updateOne = async () => {
    updatesRelacionamento += 1;
    return {};
  };
  mongoose.startSession = async () => ({
    async withTransaction(callback) { return callback(); },
    async endSession() {},
  });

  t.after(() => {
    LidMapping.find = originals.lidFind;
    Usuario.findOne = originals.usuarioFindOne;
    Usuario.updateOne = originals.usuarioUpdateOne;
    Relacionamento.updateOne = originals.relacionamentoUpdateOne;
    mongoose.startSession = originals.startSession;
    clearTimeout(pedido.timer);
  });

  const sock = {
    async sendMessage(_jid, payload) { mensagens.push(payload); },
    getName(jid) {
      return jid === destinatario ? 'Destinatário' : 'Pedinte';
    },
  };
  const msg = {
    key: { remoteJid: group, participant: destinatario },
    pushName: 'Destinatário',
    message: {
      interactiveResponseMessage: {
        nativeFlowResponseMessage: {
          paramsJson: JSON.stringify({ id: 'tico:relationship:accept:' + token }),
        },
      },
    },
  };

  const command = extractInteractiveCommand(msg.message);
  const tokenDoComando = command.startsWith('/euaceito ') ? command.slice('/euaceito '.length) : null;
  assert.equal(tokenDoComando, token);

  await handleRespostaPedidoInterativa(
    sock, msg, group, destinatario, 'accept', tokenDoComando,
    relacionamentos, pedidosPendentes, {}
  );

  assert.equal(pedidosPendentes.size, 0);
  assert.equal(relacionamentos.get(key).tipo, 'casamento');
  assert.equal(relacionamentos.get(key).desde, inicioNamoro);
  assert.ok(relacionamentos.get(key).casamentoDesde >= agora);
  assert.equal(updatesRelacionamento, 1);
  assert.equal(updatesUsuario, 2);
  assert.ok(mensagens.some(payload =>
    payload.image && /são CASADOS|CASADOS AGORA|conseguiu prender/u.test(payload.caption || '')
  ));
});

test('aceita pedido de namoro pelo comando normal e persiste o relacionamento', async t => {
  const group = '120363000000000104@g.us';
  const pedinte = '5511777777777@s.whatsapp.net';
  const destinatario = '5511666666666@s.whatsapp.net';
  const pedido = {
    tipo: 'namoro',
    jidPedinte: pedinte,
    nomePedinte: 'Pedinte',
    jid: group,
    timer: setTimeout(() => {}, 60_000),
  };
  const pedidosPendentes = new Map([[destinatario, pedido]]);
  const relacionamentos = new Map();
  const mensagens = [];
  let atualizacoesUsuario = 0;
  let atualizacoesRelacionamento = 0;

  const originals = {
    lidFind: LidMapping.find,
    usuarioFindOne: Usuario.findOne,
    usuarioUpdateOne: Usuario.updateOne,
    relacionamentoUpdateOne: Relacionamento.updateOne,
    startSession: mongoose.startSession,
  };
  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [],
  });
  Usuario.findOne = () => ({ lean: async () => null });
  Usuario.updateOne = async () => {
    atualizacoesUsuario += 1;
    return {};
  };
  Relacionamento.updateOne = async () => {
    atualizacoesRelacionamento += 1;
    return {};
  };
  mongoose.startSession = async () => ({
    async withTransaction(callback) { return callback(); },
    async endSession() {},
  });

  t.after(() => {
    LidMapping.find = originals.lidFind;
    Usuario.findOne = originals.usuarioFindOne;
    Usuario.updateOne = originals.usuarioUpdateOne;
    Relacionamento.updateOne = originals.relacionamentoUpdateOne;
    mongoose.startSession = originals.startSession;
    clearTimeout(pedido.timer);
  });

  const sock = {
    async sendMessage(_jid, payload) { mensagens.push(payload); },
    getName(jid) { return jid === destinatario ? 'Destinatário' : 'Pedinte'; },
  };
  const msg = {
    key: { remoteJid: group, participant: destinatario },
    pushName: 'Destinatário',
    message: { conversation: '/euaceito' },
  };

  const { handleEuAceito } = require('../../../src/handlers/relacionamento');
  await handleEuAceito(sock, msg, group, destinatario, relacionamentos, pedidosPendentes, {});

  const key = [group, ...[pedinte, destinatario].sort()].join('|');
  assert.equal(pedidosPendentes.size, 0);
  assert.equal(relacionamentos.get(key).tipo, 'namoro');
  assert.ok(relacionamentos.get(key).namoroDesde > 0);
  assert.equal(relacionamentos.get(key).casamentoDesde, null);
  assert.equal(atualizacoesRelacionamento, 1);
  assert.equal(atualizacoesUsuario, 2);
  assert.ok(mensagens.some(payload => payload.image || /NAMORO|ganhou o coração/u.test(payload.caption || payload.text || '')));
});

test('aceitar casamento por PN/LID preserva a chave do namoro já registado pelo PN', async t => {
  const group = '120363000000000105@g.us';
  const pedinte = '5511555555555@s.whatsapp.net';
  const destinatarioPn = '5511444444444@s.whatsapp.net';
  const destinatarioLid = '104535947214892@lid';
  const agora = Date.now();
  const inicioNamoro = agora - 5 * 24 * 60 * 60 * 1000;
  const key = [group, ...[pedinte, destinatarioPn].sort()].join('|');
  const relacionamento = {
    tipo: 'namoro',
    jidA: [pedinte, destinatarioPn].sort()[0],
    jidB: [pedinte, destinatarioPn].sort()[1],
    idGrupo: group,
    desde: inicioNamoro,
    namoroDesde: inicioNamoro,
    casamentoDesde: null,
  };
  const pedido = {
    tipo: 'casamento',
    interactiveToken: 'abcdef0123456789',
    avisosInterativos: new Set(),
    jidPedinte: pedinte,
    nomePedinte: 'Pedinte',
    jid: group,
    timer: setTimeout(() => {}, 60_000),
  };
  const pedidosPendentes = new Map([[destinatarioPn, pedido]]);
  const relacionamentos = new Map([[key, relacionamento]]);
  let savedIds = null;

  const originals = {
    lidFind: LidMapping.find,
    usuarioFindOne: Usuario.findOne,
    usuarioUpdateOne: Usuario.updateOne,
    relacionamentoUpdateOne: Relacionamento.updateOne,
    startSession: mongoose.startSession,
  };
  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [{ lid: destinatarioLid, pn: destinatarioPn, source: 'group_metadata' }],
  });
  Usuario.findOne = () => ({ lean: async () => null });
  Usuario.updateOne = async () => ({});
  Relacionamento.updateOne = async (filter, update) => {
    savedIds = [update?.$set?.jidA, update?.$set?.jidB];
    return {};
  };
  mongoose.startSession = async () => ({
    async withTransaction(callback) { return callback(); },
    async endSession() {},
  });

  t.after(() => {
    LidMapping.find = originals.lidFind;
    Usuario.findOne = originals.usuarioFindOne;
    Usuario.updateOne = originals.usuarioUpdateOne;
    Relacionamento.updateOne = originals.relacionamentoUpdateOne;
    mongoose.startSession = originals.startSession;
    clearTimeout(pedido.timer);
  });

  const mensagens = [];
  const sock = {
    async sendMessage(_jid, payload) { mensagens.push(payload); },
    getName() { return 'Destinatário'; },
  };
  const msg = {
    key: {
      remoteJid: group,
      participant: destinatarioLid,
      participantPn: destinatarioPn,
    },
    pushName: 'Destinatário',
    message: {
      interactiveResponseMessage: {
        nativeFlowResponseMessage: {
          paramsJson: JSON.stringify({ id: 'tico:relationship:accept:abcdef0123456789' }),
        },
      },
    },
  };

  await handleRespostaPedidoInterativa(
    sock, msg, group, destinatarioLid, 'accept', pedido.interactiveToken,
    relacionamentos, pedidosPendentes, {}
  );

  assert.equal(pedidosPendentes.size, 0);
  assert.equal(relacionamentos.size, 1);
  assert.equal(relacionamentos.get(key).tipo, 'casamento');
  assert.deepEqual(new Set(savedIds), new Set([pedinte, destinatarioPn]));
  assert.ok(mensagens.some(payload => payload.image || /CASADOS|prender/u.test(payload.caption || payload.text || '')));
});

test('reconhece pedido pendente quando a resposta de texto chega pelo alias LID', async t => {
  const recipientPn = '5511333333333@s.whatsapp.net';
  const recipientLid = '104535947214893@lid';
  const pedido = {
    tipo: 'namoro',
    jidPedinte: '5511222222222@s.whatsapp.net',
    jid: '120363000000000106@g.us',
  };
  const pedidosPendentes = new Map([[recipientPn, pedido]]);
  const originalLidFind = LidMapping.find;

  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [{ lid: recipientLid, pn: recipientPn, source: 'group_metadata' }],
  });
  t.after(() => { LidMapping.find = originalLidFind; });

  const msg = {
    key: {
      remoteJid: pedido.jid,
      participant: recipientLid,
      participantPn: recipientPn,
    },
    message: { conversation: 'sim' },
  };

  const { hasPendingRequestForMessage } = require('../../../src/handlers/relacionamento');
  assert.equal(await hasPendingRequestForMessage(recipientLid, msg, pedidosPendentes), true);
  assert.equal(await hasPendingRequestForMessage('5511999999999@s.whatsapp.net', {
    key: { remoteJid: pedido.jid, participant: '5511999999999@s.whatsapp.net' },
  }, pedidosPendentes), false);
});

test('o botão interativo de recusa remove apenas o pedido correspondente', async t => {
  const group = '120363000000000107@g.us';
  const destinatario = '5511111111111@s.whatsapp.net';
  const pedido = {
    tipo: 'namoro',
    interactiveToken: 'fedcba9876543210',
    avisosInterativos: new Set(),
    jidPedinte: '5511000000000@s.whatsapp.net',
    nomePedinte: 'Pedinte',
    jid: group,
    timer: setTimeout(() => {}, 60_000),
  };
  const pedidosPendentes = new Map([[destinatario, pedido]]);
  const mensagens = [];
  const originals = { lidFind: LidMapping.find };
  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [],
  });
  t.after(() => {
    LidMapping.find = originals.lidFind;
    clearTimeout(pedido.timer);
  });

  const { handleRespostaPedidoInterativa } = require('../../../src/handlers/relacionamento');
  const command = extractInteractiveCommand({
    interactiveResponseMessage: {
      nativeFlowResponseMessage: {
        paramsJson: JSON.stringify({ id: 'tico:relationship:reject:' + pedido.interactiveToken }),
      },
    },
  });
  assert.equal(command, '/eurecuso ' + pedido.interactiveToken);

  const sock = {
    async sendMessage(_jid, payload) { mensagens.push(payload); },
    getName() { return 'Destinatário'; },
  };
  const msg = {
    key: { remoteJid: group, participant: destinatario },
    pushName: 'Destinatário',
    message: { conversation: command },
  };

  await handleRespostaPedidoInterativa(
    sock, msg, group, destinatario, 'reject', pedido.interactiveToken,
    new Map(), pedidosPendentes, {}
  );

  assert.equal(pedidosPendentes.size, 0);
  assert.ok(mensagens.length > 0);
});
