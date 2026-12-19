'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const mongoose = require('mongoose');

const {
  createTicoCommunityScheduledMessageModel,
  scheduledMessageSchema,
} = require('../../src/models/billing/TicoCommunityScheduledMessage');

test('registra a coleção operacional com prefixo exclusivo do instanceId', async () => {
  const isolatedMongoose = new mongoose.Mongoose();
  const connection = isolatedMongoose.createConnection();
  try {
    const Model = createTicoCommunityScheduledMessageModel(connection, 'community-client-01');
    assert.equal(Model.collection.collectionName, 'community-client-01__ticocommunityscheduledmessages');
    assert.equal(connection.models['TicoCommunityScheduledMessage_community-client-01'], Model);
    assert.equal(isolatedMongoose.models['TicoCommunityScheduledMessage_community-client-01'], undefined);
  } finally {
    await connection.close();
  }
});

test('não permite criar o modelo sem instanceId válido', () => {
  const isolatedMongoose = new mongoose.Mongoose();
  const connection = isolatedMongoose.createConnection();
  try {
    assert.throws(
      () => createTicoCommunityScheduledMessageModel(connection, 'primary'),
      /instanceId válido/,
    );
  } finally {
    void connection.close();
  }
});

test('schema valida mensagem, horário, dias e grupo', async () => {
  const isolatedMongoose = new mongoose.Mongoose();
  const connection = isolatedMongoose.createConnection();
  try {
    const Model = createTicoCommunityScheduledMessageModel(connection, 'community-client-02');
    const valid = new Model({
      instanceId: 'community-client-02',
      scheduleId: 'MSG-A1B2C3D4',
      groupId: '120363000000000001@g.us',
      message: 'Bom dia, pessoal!',
      time: '08:30',
      weekdays: [1, 3, 5],
      timeZone: 'America/Sao_Paulo',
      createdBy: '5511999999999@s.whatsapp.net',
    });
    await valid.validate();

    const invalid = new Model({
      instanceId: 'community-client-02',
      scheduleId: 'MSG-A1B2C3D5',
      groupId: 'not-a-group',
      message: 'x'.repeat(1001),
      time: '25:90',
      weekdays: [1, 1, 7],
      createdBy: '5511999999999@s.whatsapp.net',
    });
    const error = await invalid.validate().then(() => null, caught => caught);
    assert.ok(error?.errors?.groupId);
    assert.ok(error?.errors?.message);
    assert.ok(error?.errors?.time);
    assert.ok(error?.errors?.weekdays);
  } finally {
    await connection.close();
  }
});

test('índices cobrem ID único e consulta por instância/grupo/estado', () => {
  const indexes = scheduledMessageSchema.indexes();
  assert.equal(indexes.some(([fields, options]) => fields.scheduleId === 1 && options.unique), true);
  assert.equal(indexes.some(([fields]) =>
    fields.instanceId === 1 && fields.groupId === 1 && fields.status === 1
  ), true);
  assert.equal(indexes.some(([fields, options]) =>
    fields.instanceId === 1 && fields.groupId === 1 && fields.activeSlot === 1 &&
    options.unique === true && options.partialFilterExpression?.activeSlot?.$type === 'number'
  ), true);
});
