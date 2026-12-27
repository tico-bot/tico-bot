'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const { handleFiltros } = require('../../../src/handlers/grupo/info');

test('!filtros mostra o estado de todas as proteções num cabeçalho compacto', async () => {
  const group = '120363000000000201@g.us';
  const admin = '5511999999999@s.whatsapp.net';
  const sent = [];
  const cache = global._groupMetadataCache || (global._groupMetadataCache = new Map());
  const previousCache = cache.get(group);
  const originalFindOne = GrupoConfig.findOne;

  const config = {
    antiLink: false,
    antiLinkMode: 'adv_del',
    antiDeleteAtivo: true,
    antiEditAtivo: false,
    antiLinkGp: null,
    antiLinkGpMode: 'ban',
    antiPalavraAtivo: true,
    antiPalavraMode: 'del',
    antiPalavrasProibidas: ['palavra-teste'],
    antiStatusGrupoAtivo: false,
    figurinhaBanidaAtiva: false,
    antiFloodAtivo: true,
    antiFloodLimite: 8,
    antiFloodJanelaMs: 12000,
    slowModeAtivo: false,
  };

  GrupoConfig.findOne = () => ({ lean: async () => config });
  cache.delete(group);

  const sock = {
    async groupMetadata() {
      return { subject: 'Grupo de teste', participants: [{ id: admin, admin: 'admin' }] };
    },
    async sendMessage(...args) {
      sent.push(args);
    },
  };
  const msg = { key: { remoteJid: group, participant: admin }, message: {} };

  try {
    await handleFiltros(sock, msg, group);

    assert.equal(sent.length, 1);
    const texto = sent[0][1].text;
    assert.match(texto, /^┏━ 🛡️ FILTROS ━┓/u);
    assert.match(texto, /Estado atual do grupo/u);
    assert.match(texto, /Anti-Link de Grupos/u);
    assert.match(texto.replace(/┋/gu, ' ').replace(/\s+/gu, ' '), /\*Anti-Link de Grupos:\* Inativo/u);
    assert.match(texto, /\*Anti-Delete:\* Ativo/u);
    assert.match(texto, /\*Anti-Edit:\* Inativo/u);
    assert.doesNotMatch(texto, /Herdado do Anti-Link/u);
    assert.match(texto, /Anti-Status do Grupo/u);
    assert.match(texto, /Anti-Flood/u);
    assert.match(texto.replace(/┋/gu, ' ').replace(/\s+/gu, ' '), /8 msgs\/12s/u);
    assert.match(texto, /Figurinhas Banidas/u);
    assert.match(texto, /3 ativos · 14 inativos/u);
    assert.doesNotMatch(texto, /PAINEL DE ESTATÍSTICAS/u);
  } finally {
    GrupoConfig.findOne = originalFindOne;
    if (previousCache) cache.set(group, previousCache);
    else cache.delete(group);
  }
});

test('!filtros recusa participantes que não são administradores nem moderadores', async () => {
  const group = '120363000000000202@g.us';
  const member = '5511888888888@s.whatsapp.net';
  const sent = [];
  const cache = global._groupMetadataCache || (global._groupMetadataCache = new Map());
  const previousCache = cache.get(group);
  const originalFindOne = GrupoConfig.findOne;
  GrupoConfig.findOne = () => ({ lean: async () => ({ moderadores: [] }) });
  cache.delete(group);

  const sock = {
    async groupMetadata() {
      return { participants: [{ id: member, admin: null }] };
    },
    async sendMessage(...args) {
      sent.push(args);
    },
  };
  const msg = { key: { remoteJid: group, participant: member }, message: {} };

  try {
    await handleFiltros(sock, msg, group);
    assert.equal(sent.length, 1);
    assert.match(sent[0][1].text, /Apenas administradores ou moderadores autorizados/u);
  } finally {
    GrupoConfig.findOne = originalFindOne;
    if (previousCache) cache.set(group, previousCache);
    else cache.delete(group);
  }
});
