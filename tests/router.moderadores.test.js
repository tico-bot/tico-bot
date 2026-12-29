'use strict';
require('./helpers/group-moderation-store').install();

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../src/models/GrupoConfig');
const Usuario = require('../src/models/Usuario');
const CarteiraGrupo = require('../src/models/CarteiraGrupo');
const grupoHandler = require('../src/handlers/grupo');
const router = require('../src/router');
const { invalidateGroupMetadataCached } = require('../src/handlers/grupo/helpers');

const GROUP = '120363333333333333@g.us';
const ADMIN = '5511888888888@s.whatsapp.net';
const MEMBER = '5511999999999@s.whatsapp.net';

const originalFindOne = GrupoConfig.findOne;
const originalUsuarioMethods = {
  findOne: Usuario.findOne,
  findOneAndUpdate: Usuario.findOneAndUpdate,
  incrementarMensagem: CarteiraGrupo.incrementarMensagem,
  incrementXp: CarteiraGrupo.incrementXp,
};
const originalHandlers = {
  promote: grupoHandler.handlePromoverModerador,
  demote: grupoHandler.handleRebaixarModerador,
  list: grupoHandler.handleModeradores,
};

function makeSocket(participants) {
  return {
    user: { id: '5511555555555@s.whatsapp.net' },
    getName(jid) {
      return participants.find(participant => participant.id === jid)?.notify || null;
    },
    async groupMetadata() {
      return { id: GROUP, participants };
    },
    async sendMessage() {
      return {};
    },
  };
}

test('router encaminha os três comandos novos para os handlers de gestão de moderadores', async () => {
  const participants = [
    { id: ADMIN, admin: 'admin', notify: 'Admin' },
    { id: MEMBER, admin: null, notify: 'Membro' },
  ];
  const calls = [];
  const sock = makeSocket(participants);

  GrupoConfig.findOne = () => ({
    select() { return this; },
    lean: async () => ({
      idGrupo: GROUP,
      botAtivo: true,
      planoAcessoManual: 'vip',
    }),
  });
  Usuario.findOne = () => ({
    select() { return this; },
    lean: async () => null,
  });
  Usuario.findOneAndUpdate = async () => null;
  CarteiraGrupo.incrementarMensagem = async () => null;
  CarteiraGrupo.incrementXp = async () => null;
  grupoHandler.handlePromoverModerador = async (...args) => calls.push(['promote', ...args]);
  grupoHandler.handleRebaixarModerador = async (...args) => calls.push(['demote', ...args]);
  grupoHandler.handleModeradores = async (...args) => calls.push(['list', ...args]);

  router.invalidateGrupoConfigCache(GROUP);
  invalidateGroupMetadataCached(GROUP);

  try {
    const commands = [
      ['!promovermoderador @membro', 'promote'],
      ['!rebaixarmoderador @membro', 'demote'],
      ['!moderadores', 'list'],
    ];

    for (const [text, expected] of commands) {
      const msg = {
        key: {
          remoteJid: GROUP,
          participant: ADMIN,
          id: 'moderator-router-' + expected,
        },
        pushName: 'Admin',
        message: {
          extendedTextMessage: {
            text,
            contextInfo: { mentionedJid: [MEMBER] },
          },
        },
      };
      await router.handleMessage(sock, msg);
    }

    assert.deepEqual(calls.map(call => call[0]), ['promote', 'demote', 'list']);
    assert.equal(calls[0][1].user.id, sock.user.id);
    assert.equal(calls[1][1].user.id, sock.user.id);
    assert.equal(calls[2][1].user.id, sock.user.id);
  } finally {
    GrupoConfig.findOne = originalFindOne;
    Usuario.findOne = originalUsuarioMethods.findOne;
    Usuario.findOneAndUpdate = originalUsuarioMethods.findOneAndUpdate;
    CarteiraGrupo.incrementarMensagem = originalUsuarioMethods.incrementarMensagem;
    CarteiraGrupo.incrementXp = originalUsuarioMethods.incrementXp;
    grupoHandler.handlePromoverModerador = originalHandlers.promote;
    grupoHandler.handleRebaixarModerador = originalHandlers.demote;
    grupoHandler.handleModeradores = originalHandlers.list;
    router.invalidateGrupoConfigCache(GROUP);
    invalidateGroupMetadataCached(GROUP);
  }
});
