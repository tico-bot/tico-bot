'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const LidMapping = require('../../models/LidMapping');
const CasalEstado = require('../../models/CasalEstado');
const Usuario = require('../../models/Usuario');
const Relacionamento = require('../../models/Relacionamento');
const relacionamento = require('./index');
const { handleBeijo, handleAbraco, handleDeclarar, handleStatus } = require('./extra');
const { envolverSocketTico } = require('../diversao/tico-ui');

const GROUP = '120363000000000091@g.us';
const SENDER_LID = '104535947214891@lid';
const SENDER_PN = '5514997282318@s.whatsapp.net';
const PARTNER_PN = '5531999999999@s.whatsapp.net';

function makeQuery(rows) {
  return {
    select() { return this; },
    lean: async () => rows,
  };
}

function mockIdentityAndPersistence(t, mappings = []) {
  const originals = {
    lidFind: LidMapping.find,
    casalCreate: CasalEstado.create,
    casalDelete: CasalEstado.deleteOne,
    usuarioFindOne: Usuario.findOne,
    usuarioUpdateMany: Usuario.updateMany,
    relacionamentoUpdateOne: Relacionamento.updateOne,
  };

  LidMapping.find = query => {
    const conditions = query?.$or || [query || {}];
    const rows = mappings.filter(mapping => conditions.some(condition =>
      condition?.lid?.$in?.includes(mapping.lid) ||
      condition?.pn?.$in?.includes(mapping.pn)
    ));
    return makeQuery(rows);
  };

  CasalEstado.create = async () => ({});
  CasalEstado.deleteOne = async () => ({});
  Usuario.findOne = () => ({ lean: async () => null });
  Usuario.updateMany = async () => ({});
  Relacionamento.updateOne = async () => ({});

  t.after(() => {
    LidMapping.find = originals.lidFind;
    CasalEstado.create = originals.casalCreate;
    CasalEstado.deleteOne = originals.casalDelete;
    Usuario.findOne = originals.usuarioFindOne;
    Usuario.updateMany = originals.usuarioUpdateMany;
    Relacionamento.updateOne = originals.relacionamentoUpdateOne;
  });
}

function makeRelationship(jidA, jidB) {
  const key = [GROUP, ...[jidA, jidB].sort()].join('|');
  return {
    key,
    map: new Map([[key, {
      idGrupo: GROUP,
      jidA,
      jidB,
      tipo: 'namoro',
      desde: Date.now() - 60_000,
      nomeA: 'Felipe',
      nomeB: 'Parceiro',
    }]]),
  };
}

function makeSocket() {
  const replies = [];
  return {
    replies,
    sock: {
      async sendMessage(_jid, payload) { replies.push(payload); },
      getName(jid) {
        return jid === PARTNER_PN ? 'Parceiro' : 'Felipe';
      },
    },
  };
}

test('bloqueia /beijo quando os dois lados do casal são a mesma identidade PN/LID', async t => {
  mockIdentityAndPersistence(t, [{ lid: SENDER_LID, pn: SENDER_PN }]);
  const { key, map } = makeRelationship(SENDER_LID, SENDER_PN);
  const { sock, replies } = makeSocket();
  const msg = {
    key: { remoteJid: GROUP, participant: SENDER_LID },
    pushName: 'Felipe',
    message: { conversation: '/beijo' },
  };
  const diarioKey = `${key}:beijo:${relacionamento.hoje()}`;

  await handleBeijo(sock, msg, GROUP, 'Felipe', SENDER_LID, map);

  assert.equal(replies.length, 1);
  assert.match(replies[0].text, /não pode fazer esse carinho em si mesmo/i);
  assert.equal(relacionamento.diariosUsados.has(diarioKey), false);
  assert.equal(relacionamento.xpCasais.has(key), false);
});

test('bloqueia /abraco para si mesmo quando o destino marcado é o alias PN do remetente LID', async t => {
  mockIdentityAndPersistence(t, [{ lid: SENDER_LID, pn: SENDER_PN }]);
  const { sock, replies } = makeSocket();
  const msg = {
    key: { remoteJid: GROUP, participant: SENDER_LID },
    pushName: 'Felipe',
    message: { extendedTextMessage: { contextInfo: { mentionedJid: [SENDER_PN] } } },
  };

  await handleAbraco(sock, msg, GROUP, 'Felipe', SENDER_LID, new Map());

  assert.equal(replies.length, 1);
  assert.match(replies[0].text, /não pode fazer esse carinho em si mesmo/i);
});

test('permite /beijo quando o parceiro é uma pessoa distinta, mesmo com remetente em LID', async t => {
  mockIdentityAndPersistence(t, [{ lid: SENDER_LID, pn: SENDER_PN }]);
  const { map } = makeRelationship(SENDER_LID, PARTNER_PN);
  const { sock, replies } = makeSocket();
  const msg = {
    key: { remoteJid: GROUP, participant: SENDER_LID },
    pushName: 'Felipe',
    message: { conversation: '/beijo' },
  };

  await handleBeijo(sock, msg, GROUP, 'Felipe', SENDER_LID, map);

  assert.equal(replies.length, 1);
  assert.match(replies[0].text, /deu um beijo apaixonado em para \*Parceiro\*/i);
});

test('permite consultar /status quando o remetente LID tem um PN parceiro distinto', async t => {
  mockIdentityAndPersistence(t, [{ lid: SENDER_LID, pn: SENDER_PN }]);
  const { map } = makeRelationship(SENDER_LID, PARTNER_PN);
  const { sock, replies } = makeSocket();
  const msg = {
    key: { remoteJid: GROUP, participant: SENDER_LID },
    pushName: 'Felipe',
    message: { conversation: '/status' },
  };

  await handleStatus(envolverSocketTico(sock), msg, GROUP, SENDER_LID, map);

  assert.equal(replies.length, 1);
  assert.ok(replies[0].text.startsWith('┏'), 'o /status deve começar com a moldura superior do cartão');
  assert.equal(replies[0].text.split('\n')[1], '┋✦ 💕 STATUS DO RELACIONAMENTO 💕 ✦');
  const [topBorder, heading, bottomBorder] = replies[0].text.split('\n');
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  const molduraBase = `┏┉${ornamento}┉┓`;
  const extensao = Math.ceil(Math.max(0, stringWidth(heading) - stringWidth(molduraBase)) / 2);
  const margem = '┉'.repeat(1 + extensao);
  assert.equal(topBorder, `┏${margem}${ornamento}${margem}┓`);
  assert.equal(bottomBorder, `┗${margem}${ornamento}${margem}┛`);
  assert.equal(stringWidth(topBorder), stringWidth(bottomBorder));
  assert.equal(stringWidth(topBorder), stringWidth(replies[0].text.split('\n').at(-1)));
  assert.match(replies[0].text, /\n┗.*┛\n/);
  assert.doesNotMatch(replies[0].text, /RESPOSTA/);
  assert.match(replies[0].text, /STATUS DO RELACIONAMENTO/);
  assert.match(replies[0].text, /Parceiro/);
  assert.doesNotMatch(replies[0].text, /registado com você nos dois lados/i);
});

test('bloqueia comandos de casal como /declarar se o registo aponta para a própria pessoa', async t => {
  mockIdentityAndPersistence(t, [{ lid: SENDER_LID, pn: SENDER_PN }]);
  const { map } = makeRelationship(SENDER_LID, SENDER_PN);
  const { sock, replies } = makeSocket();
  const content = {
    extendedTextMessage: { text: '/declarar Eu me amo!' },
  };
  const msg = {
    key: { remoteJid: GROUP, participant: SENDER_LID },
    pushName: 'Felipe',
    message: content,
  };

  await handleDeclarar(sock, msg, content, GROUP, 'Felipe', SENDER_LID, map);

  assert.equal(replies.length, 1);
  assert.match(replies[0].text, /registado com você nos dois lados/i);
  assert.doesNotMatch(replies[0].text, /DECLARAÇÃO DE AMOR/i);
});
