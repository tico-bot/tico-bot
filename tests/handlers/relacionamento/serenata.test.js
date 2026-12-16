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
const { handleSerenata } = require('../../../src/handlers/relacionamento/extra');

const GROUP = '120363000000000092@g.us';
const SENDER = '5514997282318@s.whatsapp.net';
const PARTNER = '5531999999999@s.whatsapp.net';
const VIDEO_PATH = path.resolve(__dirname, '..', '..', '..', 'Audio-Image', 'anivercasado.mp4');

test('/serenata envia anivercasado.mp4, consome a vela e concede XP', async t => {
  const originals = {
    lidFind: LidMapping.find,
    casalCreate: CasalEstado.create,
    casalDelete: CasalEstado.deleteOne,
    usuarioFindOne: Usuario.findOne,
    usuarioFindOneAndUpdate: Usuario.findOneAndUpdate,
    usuarioUpdateMany: Usuario.updateMany,
    relacionamentoUpdateOne: Relacionamento.updateOne,
  };

  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [],
  });
  CasalEstado.create = async () => ({});
  CasalEstado.deleteOne = async () => ({});
  Usuario.findOne = () => ({ lean: async () => ({ inventory: { vela: 1 } }) });
  Usuario.findOneAndUpdate = async () => ({ inventory: { vela: 0 } });
  Usuario.updateMany = async () => ({});
  Relacionamento.updateOne = async () => ({});

  const key = [GROUP, ...[SENDER, PARTNER].sort()].join('|');
  const diarioKey = key + ':serenata:' + relacionamento.hoje();
  relacionamento.diariosUsados.delete(diarioKey);
  relacionamento.xpCasais.delete(key);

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

  assert.ok(fs.existsSync(VIDEO_PATH), 'anivercasado.mp4 precisa existir na pasta Audio-Image');
  const videoOriginal = fs.readFileSync(VIDEO_PATH);

  const relacionamentos = new Map([[key, {
    idGrupo: GROUP,
    jidA: SENDER,
    jidB: PARTNER,
    tipo: 'casamento',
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
    message: { conversation: '/serenata' },
  };

  await handleSerenata(sock, msg, GROUP, 'Felipe', SENDER, relacionamentos);

  assert.equal(mensagens.length, 1);
  assert.ok(Buffer.isBuffer(mensagens[0].payload.video));
  assert.deepEqual(mensagens[0].payload.video, videoOriginal);
  assert.match(mensagens[0].payload.caption, /Felipe.*serenata.*Parceiro/i);
  assert.match(mensagens[0].payload.caption, /\+20 XP/);
  assert.match(mensagens[0].payload.caption, /Vela Aromática.*restantes.*0/i);
  assert.equal(relacionamento.xpCasais.get(key), 20);
  assert.equal(relacionamento.diariosUsados.has(diarioKey), true);
});
