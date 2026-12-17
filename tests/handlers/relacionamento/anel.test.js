'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const LidMapping = require('../../../src/models/LidMapping');
const CasalEstado = require('../../../src/models/CasalEstado');
const Usuario = require('../../../src/models/Usuario');
const Relacionamento = require('../../../src/models/Relacionamento');
const relacionamento = require('../../../src/handlers/relacionamento/index');
const { handleAnel } = require('../../../src/handlers/relacionamento/extra');

const GROUP = '120363000000000091@g.us';
const SENDER = '5514997282318@s.whatsapp.net';
const PARTNER = '5531999999999@s.whatsapp.net';
const IMAGE_PATH = path.resolve(__dirname, '..', '..', '..', 'Audio-Image', 'imagemanel.jpg');

function query(rows) {
  return {
    select() { return this; },
    lean: async () => rows,
  };
}

test('configura /anel como carinho que consome Anel, envia imagem e concede XP', async t => {
  const originals = {
    lidFind: LidMapping.find,
    casalCreate: CasalEstado.create,
    casalDelete: CasalEstado.deleteOne,
    usuarioFindOne: Usuario.findOne,
    usuarioFindOneAndUpdate: Usuario.findOneAndUpdate,
    usuarioUpdateMany: Usuario.updateMany,
    relacionamentoUpdateOne: Relacionamento.updateOne,
  };

  LidMapping.find = () => query([]);
  CasalEstado.create = async () => ({});
  CasalEstado.deleteOne = async () => ({});
  Usuario.findOne = () => ({ lean: async () => ({ inventory: { anel: 1 } }) });
  Usuario.findOneAndUpdate = async () => ({ inventory: { anel: 0 } });
  Usuario.updateMany = async () => ({});
  Relacionamento.updateOne = async () => ({});

  t.after(() => {
    LidMapping.find = originals.lidFind;
    CasalEstado.create = originals.casalCreate;
    CasalEstado.deleteOne = originals.casalDelete;
    Usuario.findOne = originals.usuarioFindOne;
    Usuario.findOneAndUpdate = originals.usuarioFindOneAndUpdate;
    Usuario.updateMany = originals.usuarioUpdateMany;
    Relacionamento.updateOne = originals.relacionamentoUpdateOne;
    relacionamento.diariosUsados.delete(diarioKey);
    relacionamento.xpCasais.delete(key);
  });

  assert.ok(fs.existsSync(IMAGE_PATH), 'imagemanel.jpg precisa existir na pasta Audio-Image');

  const key = [GROUP, ...[SENDER, PARTNER].sort()].join('|');
  const diarioKey = key + ':anel:' + relacionamento.hoje();
  relacionamento.diariosUsados.delete(diarioKey);
  relacionamento.xpCasais.delete(key);

  const relacionamentos = new Map([[key, {
    idGrupo: GROUP,
    jidA: SENDER,
    jidB: PARTNER,
    tipo: 'namoro',
    desde: Date.now() - 60_000,
    nomeA: 'Felipe',
    nomeB: 'Parceiro',
  }]]);
  const mensagens = [];
  const sock = {
    async sendMessage(_jid, payload, options) {
      mensagens.push({ payload, options });
    },
    getName(jid) {
      return jid === SENDER ? 'Felipe' : 'Parceiro';
    },
  };
  const msg = {
    key: { remoteJid: GROUP, participant: SENDER },
    pushName: 'Felipe',
    message: { conversation: '/anel' },
  };

  await handleAnel(sock, msg, GROUP, 'Felipe', SENDER, relacionamentos);

  assert.equal(mensagens.length, 1);
  assert.ok(Buffer.isBuffer(mensagens[0].payload.image));
  assert.ok(mensagens[0].payload.image.length > 0);
  assert.match(mensagens[0].payload.caption, /Felipe.*deu um anel especial para.*Parceiro/i);
  assert.match(mensagens[0].payload.caption, /Anel.*restantes.*0/i);
  assert.match(mensagens[0].payload.caption, /\+25 XP/);
  assert.equal(relacionamento.xpCasais.get(key), 25);
  assert.equal(relacionamento.diariosUsados.has(diarioKey), true);
});

test('/anel aparece no menu do casal e está ligado ao router', () => {
  const router = fs.readFileSync(path.resolve(__dirname, '../../../src/router.js'), 'utf8');
  const menu = fs.readFileSync(path.resolve(__dirname, '../../../src/handlers/menus/casal.js'), 'utf8');
  const economia = require('../../../src/config/economia');

  assert.match(router, /matchCmd\(cmdWord, 'anel'\).*handleAnel/s);
  assert.match(menu, /\$\{P\}anel(?:\r?\n|$)/);
  assert.match(menu, /▸ \$\{P\}abraço/);
  assert.doesNotMatch(menu, /▸ \$\{P\}abraco(?:\r?\n|$)/);
  assert.equal(economia.ITENS_LOJA?.anel?.categoria, 'casal');
});
