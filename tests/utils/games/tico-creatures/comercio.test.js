'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarComercio } = require('../../../../src/utils/games/tico-creatures/comercio');
const { obterAtivacao } = require('../../../../src/utils/games/tico-creatures/ativacao');
const { transferirGold } = require('../../../../src/utils/carteira');
const ctx = { ownerKey: '5511999999999@s.whatsapp.net', groupId: 'market@g.us' };
const enabled = { isEnabled: () => true, verifyMember: async id => id };

test('comercio desligado por padrao exige habilitacao e grupo autorizado', async () => {
  assert.equal(obterAtivacao('commerce', ctx.groupId, {}), false);
  assert.equal(obterAtivacao('commerce', ctx.groupId, { TICO_CREATURES_COMMERCE_ENABLED: 'true' }), false);
  assert.equal(obterAtivacao('commerce', ctx.groupId, { TICO_CREATURES_COMMERCE_ENABLED: 'true', TICO_CREATURES_COMMERCE_GROUPS: ctx.groupId }), true);
  const svc = criarComercio({ isEnabled: () => false, verifyMember: () => { throw Error('must not resolve'); } });
  await assert.rejects(svc.list(ctx), { code: 'FEATURE_DISABLED' });
});
test('comercio recusa identidade ausente, divergente e alias nao canonico', async () => {
  for (const verifyMember of [undefined, async () => null, async () => '12345678901@lid']) {
    await assert.rejects(criarComercio({ isEnabled: () => true, verifyMember }).list(ctx), { code: 'IDENTITY_UNVERIFIED' });
  }
});
test('precos, codigos, destinatarios e filtros invalidos falham antes de acessar Mongo', async () => {
  const svc = criarComercio(enabled);
  for (const price of [0, -1, 1.5, 1000001, NaN, Infinity]) await assert.rejects(svc.announce(ctx, { creatureId: 'test', price, requestId: 'message' }), { code: 'INVALID_PRICE' });
  for (const method of ['settle', 'inspect', 'cancel']) for (const code of [undefined, {}, '', '123', 'A'.repeat(100)]) await assert.rejects(svc[method](ctx, code), { code: 'INVALID_REQUEST' });
  for (const kind of ['GIFT', 'SWAP']) await assert.rejects(svc.announce(ctx, { creatureId: 'test', kind, recipientKey: ctx.ownerKey, requestId: 'message' }), { code: 'INVALID_RECIPIENT' });
  for (const filter of [{ min: -1 }, { page: 0 }, { level: 1.2 }, { query: {} }, { query: 'a'.repeat(101) }, { rarity: {} }]) await assert.rejects(svc.list(ctx, filter), { code: 'INVALID_FILTER' });
});
test('carteira estrita rejeita fracao antes de iniciar qualquer transferencia', async () => {
  await assert.rejects(transferirGold(ctx.ownerKey, '5511888888888@s.whatsapp.net', ctx.groupId, 1.5, 'test', { strictTransaction: true }), RangeError);
});
