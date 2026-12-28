'use strict';

const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { assertTituloCabecalhoContem } = require('../../helpers/cabecalho-cartao');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const PetSpawn = require('../../../src/models/PetSpawn');
const pets = require('../../../src/handlers/diversao/pets');

const groupJid = '120363000000000000@g.us';
const spawnTestGroupJid = '120363000000000001@g.us';
const originals = {
  findOne: GrupoConfig.findOne,
  obterOuCriar: PetSpawn.obterOuCriar,
  findOneAndUpdate: PetSpawn.findOneAndUpdate,
  readFileSync: fs.readFileSync,
};

test.after(() => {
  GrupoConfig.findOne = originals.findOne;
  PetSpawn.obterOuCriar = originals.obterOuCriar;
  PetSpawn.findOneAndUpdate = originals.findOneAndUpdate;
  fs.readFileSync = originals.readFileSync;
});

test('triggerSpawn não cria nem anuncia personagem quando /bot off está ativo', async () => {
  let reservaTentada = false;
  let mensagemEnviada = false;

  GrupoConfig.findOne = () => ({
    select() { return this; },
    async lean() { return { botAtivo: false }; },
  });
  PetSpawn.obterOuCriar = async () => {
    reservaTentada = true;
  };
  PetSpawn.findOneAndUpdate = async () => {
    reservaTentada = true;
    return {};
  };

  const sock = {
    async sendMessage() {
      mensagemEnviada = true;
    },
  };

  const resultado = await pets.triggerSpawn(sock, groupJid);

  assert.equal(resultado, false);
  assert.equal(reservaTentada, false, 'não deve reservar um personagem no banco');
  assert.equal(mensagemEnviada, false, 'não deve anunciar personagem no grupo');
});

test('triggerSpawn envia o anúncio com o cabeçalho compacto de pets', async () => {
  GrupoConfig.findOne = () => ({
    select() { return this; },
    async lean() { return { botAtivo: true }; },
  });
  PetSpawn.obterOuCriar = async () => ({ idGrupo: groupJid });
  PetSpawn.findOneAndUpdate = async () => ({ personagemAtivo: { type: 'lula' } });

  const readFileSyncOriginal = fs.readFileSync;
  fs.readFileSync = (filePath, ...args) => {
    if (String(filePath).includes('image') && String(filePath).includes('Pet')) {
      return Buffer.from('fake-pet-image');
    }
    return readFileSyncOriginal(filePath, ...args);
  };

  const enviados = [];
  const sock = {
    async sendMessage(jid, payload) {
      enviados.push({ jid, payload });
      return { key: { id: 'spawn-test' } };
    },
  };

  const resultado = await pets.triggerSpawn(sock, spawnTestGroupJid);

  assert.equal(resultado, true);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].jid, spawnTestGroupJid);
  assert.ok(Buffer.isBuffer(enviados[0].payload.image));
  assertTituloCabecalhoContem(enviados[0].payload.caption, /^┏━ .+ PERSONAGEM .+ ━┓$/u);
  assert.match(enviados[0].payload.caption, /!capturapet/u);
  assert.match(enviados[0].payload.caption, /Vai embora em \*1 hora\*/u);
});

test('a checagem respeita botAtivo e mantém o padrão ligado quando não há configuração', async () => {
  GrupoConfig.findOne = () => ({
    select() { return this; },
    async lean() { return null; },
  });
  assert.equal(await pets.grupoPodeReceberSpawn(groupJid), true);

  GrupoConfig.findOne = () => ({
    select() { return this; },
    async lean() { return { botAtivo: true }; },
  });
  assert.equal(await pets.grupoPodeReceberSpawn(groupJid), true);

  GrupoConfig.findOne = () => ({
    select() { return this; },
    async lean() { return { botAtivo: false }; },
  });
  assert.equal(await pets.grupoPodeReceberSpawn(groupJid), false);
});
