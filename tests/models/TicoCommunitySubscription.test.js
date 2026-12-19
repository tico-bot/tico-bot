'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const mongoose = require('mongoose');

const {
  createTicoCommunitySubscriptionModel,
  communitySubscriptionSchema,
} = require('../../src/models/billing/TicoCommunitySubscription');

const groupA = '120363000000000001@g.us';
const groupB = '120363000000000002@g.us';
const groupC = '120363000000000003@g.us';

test('não registra a assinatura comunitária na conexão MongoDB principal', () => {
  assert.throws(
    () => createTicoCommunitySubscriptionModel(mongoose.connection),
    /conexão principal/
  );
});

test('registra o modelo somente na conexão secundária fornecida', async () => {
  const secondaryMongoose = new mongoose.Mongoose();
  const secondaryConnection = secondaryMongoose.createConnection();
  try {
    const Model = createTicoCommunitySubscriptionModel(secondaryConnection);
    assert.equal(secondaryConnection.models.TicoCommunitySubscription, Model);
    assert.equal(secondaryMongoose.models.TicoCommunitySubscription, undefined);
    assert.equal(Model.collection.collectionName, 'ticocommunitysubscriptions');
  } finally {
    await secondaryConnection.close();
  }
});

test('modelo aceita até dois grupos e os dados do número dedicado', async () => {
  const secondaryMongoose = new mongoose.Mongoose();
  const connection = secondaryMongoose.createConnection();
  try {
    const Model = createTicoCommunitySubscriptionModel(connection);
    const subscription = new Model({
      ownerJid: '5511999999999@s.whatsapp.net',
      ownerName: 'Cliente',
      groups: [{ groupId: groupA, groupName: 'Grupo A' }, { groupId: groupB, groupName: 'Grupo B' }],
      dedicatedNumber: '+5511999999999',
      dedicatedJid: '5511999999999@s.whatsapp.net',
      status: 'active',
      startedAt: new Date('2026-12-18T00:00:00.000Z'),
      expiresAt: new Date('2027-01-18T00:00:00.000Z'),
    });
    await subscription.validate();
    assert.ok(subscription.instanceId.startsWith('tico-comunidade-'));
    assert.equal(subscription.amountCents, 1190);
    assert.equal(subscription.originalAmountCents, 1990);
    assert.equal(subscription.durationMonths, 1);
    assert.equal(subscription.lastFreeGroupTransferAt, null);
    assert.equal(subscription.freeGroupTransferPendingRequestId, null);
  } finally {
    await connection.close();
  }
});

test('modelo rejeita mais de dois grupos, grupos duplicados e número inválido', async () => {
  const secondaryMongoose = new mongoose.Mongoose();
  const connection = secondaryMongoose.createConnection();
  try {
    const Model = createTicoCommunitySubscriptionModel(connection);
    const base = {
      ownerJid: '5511999999999@s.whatsapp.net',
      groups: [{ groupId: groupA }, { groupId: groupB }, { groupId: groupC }],
    };
    const tooMany = new Model(base);
    const tooManyError = await tooMany.validate().then(() => null, error => error);
    assert.ok(tooManyError?.errors?.groups);

    const duplicate = new Model({
      ...base,
      groups: [{ groupId: groupA }, { groupId: groupA }],
    });
    const duplicateError = await duplicate.validate().then(() => null, error => error);
    assert.ok(duplicateError?.errors?.groups);

    const invalidNumber = new Model({
      ...base,
      groups: [],
      dedicatedNumber: 'abc',
    });
    const invalidNumberError = await invalidNumber.validate().then(() => null, error => error);
    assert.ok(invalidNumberError?.errors?.dedicatedNumber);
  } finally {
    await connection.close();
  }
});


test('modelo persiste a Comunidade do WhatsApp e rejeita identificador inválido', async () => {
  const secondaryMongoose = new mongoose.Mongoose();
  const connection = secondaryMongoose.createConnection();
  try {
    const Model = createTicoCommunitySubscriptionModel(connection);
    const valid = new Model({
      ownerJid: '5511999999999@s.whatsapp.net',
      whatsappCommunityId: '120363900000000001@g.us',
      whatsappCommunityName: 'Comunidade A',
    });
    await valid.validate();
    assert.equal(valid.whatsappCommunityId, '120363900000000001@g.us');
    assert.equal(valid.whatsappCommunityName, 'Comunidade A');

    const invalid = new Model({
      ownerJid: '5511999999999@s.whatsapp.net',
      whatsappCommunityId: 'not-a-community',
    });
    const error = await invalid.validate().then(() => null, caught => caught);
    assert.ok(error?.errors?.whatsappCommunityId);
  } finally {
    await connection.close();
  }
});

test('índice único impede reivindicar o mesmo grupo em assinaturas diferentes', () => {
  const indexes = communitySubscriptionSchema.indexes();
  assert.equal(indexes.some(([fields, options]) =>
    fields['groups.groupId'] === 1 && options.unique === true && options.sparse === true
  ), true);
});

test('índice parcial garante que um número dedicado não seja compartilhado', () => {
  const indexes = communitySubscriptionSchema.indexes();
  assert.equal(indexes.some(([fields, options]) =>
    fields.dedicatedNumber === 1 && options.unique === true &&
    options.partialFilterExpression?.dedicatedNumber?.$type === 'string'
  ), true);
});

test('modelo rejeita foto personalizada maior que 1 MB', async () => {
  const secondaryMongoose = new mongoose.Mongoose();
  const connection = secondaryMongoose.createConnection();
  try {
    const Model = createTicoCommunitySubscriptionModel(connection);
    const row = new Model({
      ownerJid: '5511999999999@s.whatsapp.net',
      botIdentity: { profileImageData: Buffer.alloc(1024 * 1024 + 1) },
    });
    const error = await row.validate().then(() => null, caught => caught);
    assert.ok(error?.errors?.['botIdentity.profileImageData']);
  } finally {
    await connection.close();
  }
});
