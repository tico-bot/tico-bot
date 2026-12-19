'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  now, ownerJid, otherJid, groupA, groupB, instanceA, owner, subscription, createFixture,
} = require('../../helpers/tico-community-scheduled-messages');
test('executa uma ocorrência uma única vez e não duplica após nova varredura', async () => {
  const fixture = createFixture({
    schedules: [{
      _id: 'schedule-1',
      instanceId: instanceA,
      scheduleId: 'MSG-A1B2C3D4',
      groupId: groupA,
      message: 'Bom dia!',
      time: '08:30',
      weekdays: [],
      timeZone: 'America/Sao_Paulo',
      status: 'active',
      createdBy: ownerJid,
      updatedAt: now,
      lastOccurrenceKey: null,
    }],
  });
  const sock = {
    async sendMessage(...args) { fixture.calls.sends.push(args); },
  };

  const first = await fixture.manager.processDueMessages(sock, now);
  const second = await fixture.manager.processDueMessages(sock, now);
  assert.equal(first.sent, 1);
  assert.equal(second.sent, 0);
  assert.equal(fixture.calls.sends.length, 1);
  assert.equal(fixture.calls.sends[0][0], groupA);
  assert.deepEqual(fixture.ScheduledMessage.rows[0].lastOccurrenceKey, '2026-12-18:08:30');
});

test('duas varreduras concorrentes reivindicam a ocorrência apenas uma vez', async () => {
  const fixture = createFixture({
    schedules: [{
      _id: 'schedule-1',
      instanceId: instanceA,
      scheduleId: 'MSG-A1B2C3D4',
      groupId: groupA,
      message: 'Aviso!',
      time: '08:30',
      weekdays: [],
      timeZone: 'America/Sao_Paulo',
      status: 'active',
      createdBy: ownerJid,
      updatedAt: now,
      lastOccurrenceKey: null,
    }],
  });
  const sock = { async sendMessage(...args) { fixture.calls.sends.push(args); } };
  const results = await Promise.all([
    fixture.manager.processDueMessages(sock, now),
    fixture.manager.processDueMessages(sock, now),
  ]);
  assert.equal(results.reduce((sum, result) => sum + result.sent, 0), 1);
  assert.equal(fixture.calls.sends.length, 1);
});

test('não envia para grupo removido da assinatura nem para outra instância', async () => {
  const fixture = createFixture({
    subscriptions: [subscription({ groups: [] })],
    schedules: [{
      _id: 'schedule-1',
      instanceId: instanceA,
      scheduleId: 'MSG-A1B2C3D4',
      groupId: groupA,
      message: 'Aviso!',
      time: '08:30',
      weekdays: [],
      status: 'active',
      createdBy: ownerJid,
      updatedAt: now,
      lastOccurrenceKey: null,
    }],
  });
  const sock = { async sendMessage(...args) { fixture.calls.sends.push(args); } };
  const result = await fixture.manager.processDueMessages(sock, now);
  assert.equal(result.sent, 0);
  assert.equal(fixture.calls.sends.length, 0);
});

test('separa os envios de duas assinaturas mesmo com o banco secundário compartilhado', async () => {
  const instanceB = 'community-instance-b';
  const ownerB = otherJid;
  const sharedSubscriptions = [
    subscription(),
    subscription({
      instanceId: instanceB,
      communityId: 'COM-EF56AB78',
      ownerJid: ownerB,
      ownerAliases: [ownerB],
      dedicatedNumber: '+5511888888888',
      groups: [{ groupId: groupB, groupName: 'Grupo B' }],
    }),
  ];
  const sharedSchedules = [
    {
      _id: 'schedule-a', instanceId: instanceA, scheduleId: 'MSG-A1B2C3D4',
      groupId: groupA, message: 'Somente A', time: '08:30', weekdays: [],
      status: 'active', createdBy: ownerJid, updatedAt: now, lastOccurrenceKey: null,
    },
    {
      _id: 'schedule-b', instanceId: instanceB, scheduleId: 'MSG-B1B2C3D4',
      groupId: groupB, message: 'Somente B', time: '08:30', weekdays: [],
      status: 'active', createdBy: ownerB, updatedAt: now, lastOccurrenceKey: null,
    },
  ];
  const first = createFixture({ subscriptions: sharedSubscriptions, schedules: sharedSchedules, instanceId: instanceA });
  const second = createFixture({ subscriptions: sharedSubscriptions, schedules: sharedSchedules, instanceId: instanceB });
  const sentA = [];
  const sentB = [];

  await first.manager.processDueMessages({ async sendMessage(...args) { sentA.push(args); } }, now);
  await second.manager.processDueMessages({ async sendMessage(...args) { sentB.push(args); } }, now);

  assert.deepEqual(sentA.map(args => [args[0], args[1].text]), [[groupA, '┋! Somente A']]);
  assert.deepEqual(sentB.map(args => [args[0], args[1].text]), [[groupB, '┋! Somente B']]);
});

test('limita criações concorrentes por vagas atômicas e não ultrapassa o máximo', async () => {
  const fixture = createFixture({ maxSchedulesPerGroup: 1 });
  const create = message => fixture.manager.createSchedule({
    groupId: groupA, identity: owner, createdBy: ownerJid,
    time: '08:30', message,
  });
  const results = await Promise.all([create('Primeira'), create('Segunda')]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(results.filter(result => result.reason === 'SCHEDULE_LIMIT_REACHED').length, 1);
  assert.equal(fixture.ScheduledMessage.rows.length, 1);
});

test('pausar libera uma vaga e retomar precisa reservá-la novamente', async () => {
  const fixture = createFixture({ maxSchedulesPerGroup: 1 });
  const first = await fixture.manager.createSchedule({
    groupId: groupA, identity: owner, createdBy: ownerJid,
    time: '08:30', message: 'Primeira',
  });
  await fixture.manager.changeScheduleStatus({
    groupId: groupA, identity: owner, scheduleId: first.schedule.scheduleId, action: 'pause',
  });
  assert.equal(fixture.ScheduledMessage.rows[0].activeSlot, undefined);

  const second = await fixture.manager.createSchedule({
    groupId: groupA, identity: owner, createdBy: ownerJid,
    time: '09:30', message: 'Segunda',
  });
  assert.equal(second.ok, true);

  const resume = await fixture.manager.changeScheduleStatus({
    groupId: groupA, identity: owner, scheduleId: first.schedule.scheduleId, action: 'resume',
  });
  assert.equal(resume.reason, 'SCHEDULE_LIMIT_REACHED');
  assert.equal(fixture.ScheduledMessage.rows[0].status, 'paused');
});
