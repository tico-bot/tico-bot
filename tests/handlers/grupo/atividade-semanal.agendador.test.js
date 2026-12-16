'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GrupoConfig = require('../../../src/models/GrupoConfig');
const AtividadeSemanal = require('../../../src/models/AtividadeSemanal');
const AtividadeGrupoMembro = require('../../../src/models/AtividadeGrupoMembro');
const ExtraState = require('../../../src/models/ExtraState');
const helpers = require('../../../src/handlers/grupo/helpers');

const grupo = '120363000000000001@g.us';
const botJid = '5511999999999@s.whatsapp.net';
const ownerJid = '5511888888888@s.whatsapp.net';
const membroJid = '5511777777777@s.whatsapp.net';

test('não remove participantes quando não há qualquer registo semanal para avaliar', async () => {
  const originais = {
    getGroupMetadataCached: helpers.getGroupMetadataCached,
    extraFindById: ExtraState.findById,
    extraFindOne: ExtraState.findOne,
    extraUpdateOne: ExtraState.updateOne,
    atividadeFind: AtividadeSemanal.find,
    membroFind: AtividadeGrupoMembro.find,
    configFindOne: GrupoConfig.findOne,
  };

  const atualizacoesEstado = [];
  const mensagens = [];
  const remocoes = [];

  helpers.getGroupMetadataCached = async () => ({
    owner: ownerJid,
    participants: [
      { id: botJid, admin: 'admin' },
      { id: ownerJid, admin: null },
      { id: membroJid, admin: null },
    ],
  });
  ExtraState.findById = () => ({ lean: async () => null });
  ExtraState.findOne = () => ({ lean: async () => null });
  ExtraState.updateOne = async (...args) => { atualizacoesEstado.push(args); };
  AtividadeSemanal.find = () => ({ lean: async () => [] });
  AtividadeGrupoMembro.find = () => ({ lean: async () => [] });
  GrupoConfig.findOne = () => ({
    select() {
      return { lean: async () => ({ atividadeMinimaSemanal: 100 }) };
    },
  });

  const sock = {
    user: { id: botJid },
    sendMessage: async (jid, payload) => { mensagens.push({ jid, payload }); },
    groupParticipantsUpdate: async (...args) => { remocoes.push(args); return [{ jid: args[1][0], status: 200 }]; },
  };

  try {
    const { verificarFiscalizacao } = require('../../../src/handlers/grupo/atividade-semanal.agendador');
    const resultado = await verificarFiscalizacao(sock, grupo, {
      id: '2026-12-06',
      inicio: new Date('2026-12-07T00:00:00.000Z'),
      fim: new Date('2026-12-14T00:00:00.000Z'),
    });

    assert.deepEqual(resultado, { semDados: true });
    assert.equal(remocoes.length, 0);
    assert.equal(mensagens.length, 1);
    assert.match(mensagens[0].payload.text, /FISCALIZAÇÃO SEM DADOS/u);
    assert.equal(mensagens[0].payload.text.split('\n')[0], '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓');
    assert.equal(mensagens[0].payload.text.split('\n')[2], '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛');
    assert.equal(mensagens[0].payload.text.split('\n').at(-1), '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    assert.equal(atualizacoesEstado.at(-1)[1].$set.value.status, 'sem_dados');
  } finally {
    helpers.getGroupMetadataCached = originais.getGroupMetadataCached;
    ExtraState.findById = originais.extraFindById;
    ExtraState.findOne = originais.extraFindOne;
    ExtraState.updateOne = originais.extraUpdateOne;
    AtividadeSemanal.find = originais.atividadeFind;
    AtividadeGrupoMembro.find = originais.membroFind;
    GrupoConfig.findOne = originais.configFindOne;
  }
});
