'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const carteira = require('../../../src/utils/carteira');
const identity = require('../../../src/utils/identity');
const CarteiraGrupo = require('../../../src/models/CarteiraGrupo');
const id = '5511988888888@s.whatsapp.net';
const destino = '5511999999999@s.whatsapp.net';
const grupo = '120363000111111111@g.us';

test('falha ao gravar o pet descarta a versão não persistida', async t => {
  t.mock.method(carteira, 'getCarteira', async () => ({ _id: 'teste', pets: [] }));
  t.mock.method(CarteiraGrupo, 'updateOne', async () => ({ matchedCount: 0 }));
  const { petCache, savePet } = require('../../../src/handlers/diversao/pets/persistencia');
  const key = id + ':' + grupo;
  petCache.set(key, { name: 'Anterior' });
  await assert.rejects(savePet(id, grupo, { name: 'Novo', petId: 'id1' }), /carteira não encontrada/);
  assert.equal(petCache.has(key), false);
});

test('transferência de pesca devolve o item se a leitura do destinatário falhar', async t => {
  t.mock.method(carteira, 'resolverJidCarteira', async () => destino);
  t.mock.method(identity, 'sameWhatsAppIdentity', async () => false);
  const { handleGivePesca, VARAS_PESCA } = require('../../../src/handlers/diversao/pesca');
  const [key, rod] = Object.entries(VARAS_PESCA)[0];
  const updates = [];
  t.mock.method(CarteiraGrupo, 'findOneAndUpdate', async (filter, update) => {
    updates.push([filter.idWhatsApp, update.$inc['itensPesca.' + key]]);
    return { itensPesca: { [key]: 1 } };
  });
  t.mock.method(CarteiraGrupo, 'findOne', () => ({
    async lean() { throw new Error('consulta indisponível'); },
  }));
  const msg = {
    key: { participant: id, remoteJid: grupo },
    message: { extendedTextMessage: { contextInfo: { mentionedJid: [destino] } } },
  };
  const replies = [];
  const sock = { sendMessage: async (_, payload) => replies.push(payload) };
  await handleGivePesca(sock, msg, grupo, '!givepesca @5511999999999 ' + rod.nome);
  assert.deepEqual(updates, [[id, -1], [id, 1]]);
  assert.equal(replies.length, 1);
  assert.doesNotMatch(replies[0].text, /ITEM TRANSFERIDO/);
});
