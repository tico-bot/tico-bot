'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Models = require('../../../src/models/games/tico-creatures');
const Wallet = require('../../../src/models/CarteiraGrupo');
const { criarComercio } = require('../../../src/utils/games/tico-creatures/comercio');
const uri = process.env.TICO_CREATURES_STANDALONE_TEST_URI;
if (!/^mongodb:\/\/127\.0\.0\.1:27182\/tico_creatures_it_lote7_standalone_[a-z0-9_]+$/u.test(uri || '')) throw Error('Destino standalone isolado obrigatorio; use banco reservado novo.');
let created = false;
test.before(async () => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, autoCreate: false, autoIndex: false });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  assert.equal(hello.setName, undefined);
  assert.deepEqual(await mongoose.connection.db.listCollections().toArray(), [], 'Nao reutilizar banco existente');
  created = true;
  for (const model of [...Object.values(Models), Wallet]) { await model.createCollection(); await model.createIndexes(); }
});
test.after(async () => { if (created) await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
test('standalone recusa anuncio, compra e cancelamento sem debito ou transferencia parcial', async () => {
  const ctx = { ownerKey: '5511999999999@s.whatsapp.net', groupId: 'standalone@g.us' };
  const buyer = { ...ctx, ownerKey: '5511888888888@s.whatsapp.net' };
  const creature = await Models.Creature.create({ ...ctx, creatureId: 'standalone', speciesId: 'tc_chama_cendril' });
  await Wallet.create([ctx, buyer].map(c => ({ idWhatsApp: c.ownerKey, idGrupo: c.groupId, gold: 1000 })));
  const svc = criarComercio({ isEnabled: () => true, verifyMember: async id => id });
  await assert.rejects(svc.announce(ctx, { creatureId: creature.creatureId, price: 200, requestId: 'message' }), { code: 'TRANSACTION_UNAVAILABLE' });
  assert.equal(await Models.CreatureTrade.countDocuments(), 0);
  const code = 'ABCDEF123456';
  await Models.CreatureTrade.create({ ...ctx, code, creatureId: creature.creatureId, kind: 'SALE', price: 200, requestId: 'seed', snapshot: {}, expiresAt: new Date(Date.now() + 60000) });
  await Models.Creature.updateOne({ creatureId: creature.creatureId }, { $set: { commerceReservation: code } });
  await assert.rejects(svc.settle(buyer, code), { code: 'TRANSACTION_UNAVAILABLE' });
  await assert.rejects(svc.cancel(ctx, code), { code: 'TRANSACTION_UNAVAILABLE' });
  assert.ok((await Wallet.find()).every(w => w.gold === 1000 && !w.goldHistory.length));
  assert.equal((await Models.Creature.findOne({ creatureId: creature.creatureId })).ownerKey, ctx.ownerKey);
  assert.equal((await Models.CreatureTrade.findOne({ code })).state, 'OPEN');
});
