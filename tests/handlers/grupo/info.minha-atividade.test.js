'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../helpers/texto-formatado');
const LidMapping = require('../../../src/models/LidMapping');
const CarteiraGrupo = require('../../../src/models/CarteiraGrupo');
const {
  handleMinhaAtividade,
  criarTextoMinhaAtividade,
} = require('../../../src/handlers/grupo/info.minha-atividade');

test('/atividade consulta as categorias da própria identidade sem misturar grupos', async () => {
  const group = '120363000000000201@g.us';
  const otherGroup = '120363000000000202@g.us';
  const pn = '5511999999999@s.whatsapp.net';
  const lid = '123456789012345@lid';
  const otherPn = '5511888888888@s.whatsapp.net';
  const originalFind = LidMapping.find;
  const originalWalletFind = CarteiraGrupo.find;
  const sent = [];
  const activity = new Map([
    [group + '|' + pn, {
      messages: 12, commands: 4, stickers: 2, images: 1,
      videos: 0, audios: 1, documents: 0, interactions: 1, other: 0,
    }],
    [group + '|' + lid, {
      messages: 0, commands: 1, stickers: 3, images: 0,
      videos: 0, audios: 0, documents: 0, interactions: 0, other: 0,
    }],
    [group + '|' + otherPn, { messages: 30 }],
    [otherGroup + '|' + pn, {
      messages: 999, commands: 999, stickers: 0, images: 0,
      videos: 0, audios: 0, documents: 0, interactions: 0, other: 0,
    }],
  ]);

  LidMapping.find = () => ({
    select() { return this; },
    lean: async () => [{ lid, pn, source: 'group_metadata' }],
  });

  CarteiraGrupo.find = ({ idGrupo }) => ({ select() { return this; }, lean: async () => [
    { idWhatsApp: pn, idGrupo, mensagens: 100 },
    { idWhatsApp: lid, idGrupo, mensagens: 90 },
    { idWhatsApp: otherPn, idGrupo, mensagens: 120 },
  ] });
  try {
    await handleMinhaAtividade(
      {
        sendMessage: async (...args) => { sent.push(args); },
        groupMetadata: async () => ({ participants: [{ id: pn }, { id: otherPn }] }),
      },
      { key: { remoteJid: group, participant: lid }, pushName: 'Felipe' },
      group,
      activity,
      lid,
      [pn, lid],
      { [pn]: 'Felipe' },
    );
  } finally {
    LidMapping.find = originalFind;
    CarteiraGrupo.find = originalWalletFind;
  }

  assert.equal(sent.length, 1);
  const texto = sent[0][1].text;
  assert.match(juntarContinuacoesVisuais(texto), /┏┉.*┓/u);
  assert.ok(juntarContinuacoesVisuais(texto).includes('┋✦ 📊 SUA ATIVIDADE ✦'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('Total de atividades: *25*'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('Mensagens no ranking web: *100*'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('Posição no ranking: *2º lugar*'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('Mensagens de texto: *12*'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('Comandos: *5*'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('Figurinhas: *5*'));
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /999/u);
});

test('/atividade apresenta estado vazio de forma clara', () => {
  const texto = criarTextoMinhaAtividade('Felipe', {
    messages: 0, commands: 0, stickers: 0, images: 0,
    videos: 0, audios: 0, documents: 0, interactions: 0, other: 0,
  });

  assert.ok(juntarContinuacoesVisuais(texto).includes('Total de atividades: *0*'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('Posição no ranking: _Ainda não classificado_'));
  assert.ok(juntarContinuacoesVisuais(texto).includes('Ainda não há atividades registradas'));
});

test('/atividade não funciona em conversa privada', async () => {
  const sent = [];
  await handleMinhaAtividade(
    { sendMessage: async (...args) => { sent.push(args); } },
    { key: { remoteJid: '5511999999999@s.whatsapp.net' } },
    '5511999999999@s.whatsapp.net',
    new Map(),
    '5511999999999@s.whatsapp.net',
  );

  assert.equal(sent.length, 1);
  assert.match(juntarContinuacoesVisuais(sent[0][1].text), /somente.*grupos|dentro de grupos/iu);
});
