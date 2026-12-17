'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getGroupAccessStatus,
  invalidateGroupAccessCache,
  buildLimitedGroupAccessNotice,
} = require('../../src/services/tico-group-access-policy');
const { formatarSaidaTico } = require('../../src/services/tico-messages/socket');

const groupId = '120363000000000001@g.us';
const now = new Date('2026-12-16T12:00:00.000Z');

test('libera grupos com assinatura Básica ativa', async () => {
  const Subscription = {
    findOne: async query => {
      assert.equal(query.groupId, groupId);
      assert.equal(query.status, 'active');
      assert.ok(query.expiresAt.$gt instanceof Date);
      return { plan: 'basic', status: 'active', expiresAt: new Date('2027-01-16T12:00:00.000Z') };
    },
  };

  assert.equal(
    await getGroupAccessStatus(groupId, { Subscription, now }),
    'full'
  );
});

test('libera grupos com Tico VIP ativo', async () => {
  const Subscription = {
    findOne: async () => ({
      plan: 'support',
      status: 'active',
      expiresAt: new Date('2027-01-16T12:00:00.000Z'),
    }),
  };

  assert.equal(await getGroupAccessStatus(groupId, { Subscription, now }), 'full');
});

test('restringe grupos sem assinatura ativa ou com assinatura vencida', async () => {
  const noSubscription = { findOne: async () => null };
  const expiredSubscription = {
    findOne: async () => ({
      plan: 'basic',
      status: 'active',
      expiresAt: new Date('2026-12-15T12:00:00.000Z'),
    }),
  };

  assert.equal(await getGroupAccessStatus(groupId, { Subscription: noSubscription, now }), 'limited');
  assert.equal(await getGroupAccessStatus(groupId, { Subscription: expiredSubscription, now }), 'limited');
});

test('preserva o acesso permanente dos grupos incluídos no Tico VIP', async () => {
  const Subscription = { findOne: async () => { throw new Error('não deve consultar'); } };
  for (const includedGroupId of [
    '120363409568918044@g.us',
    '120363428035975980@g.us',
    '120363412598798040@g.us',
  ]) {
    assert.equal(await getGroupAccessStatus(includedGroupId, { Subscription, now }), 'full');
  }
});

test('não bloqueia comandos quando o banco está indisponível', async () => {
  const Subscription = { findOne: async () => { throw new Error('database offline'); } };
  assert.equal(
    await getGroupAccessStatus(groupId, { Subscription, now }),
    'unavailable'
  );
});

test('monta o aviso com os comandos liberados e a orientação dos planos', () => {
  const notice = buildLimitedGroupAccessNotice('!');
  assert.match(notice, /!sa — Figurinha em áudio/u);
  assert.match(notice, /!s — Figurinha/u);
  assert.match(notice, /somente nos planos pagos/u);
  assert.match(notice, /!planos/u);

  const formatted = formatarSaidaTico(notice);
  const headerLines = formatted.split(/\r?\n/u).filter(line => line.startsWith('┏'));
  assert.equal(headerLines.length, 1, 'o aviso deve ter somente uma moldura superior');
  assert.equal(formatted.split(/\r?\n/u)[0], '┏━ ⚠️ MODO GRÁTIS ━┓');
  const duplicatedSidebars = formatted.split('\n').filter(line =>
    [...line].filter(char => char === '┋').length > 1
  );
  assert.deepEqual(duplicatedSidebars, [], 'cada linha deve ter no máximo um marcador lateral');
  assert.doesNotMatch(formatted, /⋆｡𖦹°✦/u, 'não deve preservar a moldura manual antiga');
});

test('permite invalidar o cache de um grupo ou de todos', () => {
  invalidateGroupAccessCache(groupId);
  invalidateGroupAccessCache();
});
