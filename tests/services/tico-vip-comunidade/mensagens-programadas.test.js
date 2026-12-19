'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  createCommunityScheduledMessageManager,
  SCHEDULE_INTERVAL_MS,
} = require('../../../src/services/tico-vip-comunidade/mensagens-programadas');
const {
  normalizarHora,
  normalizarDias,
  normalizarMensagem,
  normalizarGroupId,
  isDue,
} = require('../../../src/services/tico-vip-comunidade/mensagens-programadas-utils');
const {
  now, ownerJid, otherJid, groupA, groupB, instanceA, owner, subscription, createFixture,
} = require('../../helpers/tico-community-scheduled-messages');
test('normaliza horário, dias, texto e identificador central de grupo', () => {
  assert.equal(normalizarHora('08:05'), '08:05');
  assert.equal(normalizarHora('24:00'), null);
  assert.deepEqual(normalizarDias([5, 1, 5]), [1, 5]);
  assert.equal(normalizarDias([7]), null);
  assert.equal(normalizarDias([null]), null);
  assert.equal(normalizarMensagem('  Bom dia!  '), 'Bom dia!');
  assert.equal(normalizarMensagem(''), null);
  assert.equal(normalizarMensagem('x'.repeat(1001)), null);
  assert.equal(normalizarGroupId(groupA), groupA);
  assert.equal(normalizarGroupId(ownerJid), null);
});

test('usa o fuso e o calendário central do Tico para interpretar os horários', () => {
  const { TZ, agoraLocal } = require('../../../src/utils/config/tempo');
  const local = agoraLocal(new Date('2026-12-18T12:00:00.000Z'));
  assert.equal(TZ, 'America/Sao_Paulo');
  assert.deepEqual(
    { iso: local.iso, hora: local.hora, minuto: local.minuto, diaSemana: local.diaSemana },
    { iso: '2026-12-18', hora: 9, minuto: 0, diaSemana: 5 },
  );
});

test('reconhece horários diários e recorrência apenas nos dias selecionados', () => {
  const local = { iso: '2026-12-18', hora: 8, minuto: 30, diaSemana: 5 };
  assert.equal(isDue({ time: '08:30', weekdays: [] }, local), true);
  assert.equal(isDue({ time: '08:30', weekdays: [1, 3, 5] }, local), true);
  assert.equal(isDue({ time: '08:30', weekdays: [1, 3] }, local), false);
  assert.equal(isDue({ time: '08:31', weekdays: [] }, local), false);
  assert.equal(SCHEDULE_INTERVAL_MS, 15_000);
});

test('só o titular da assinatura ativa, com número cadastrado e grupo vinculado pode criar', async () => {
  const fixture = createFixture();
  const deniedOwner = await fixture.manager.createSchedule({
    groupId: groupA,
    identity: { aliases: [otherJid] },
    createdBy: otherJid,
    time: '08:30',
    message: 'Aviso',
  });
  assert.equal(deniedOwner.reason, 'NOT_OWNER');

  const notLinked = await fixture.manager.createSchedule({
    groupId: groupB,
    identity: owner,
    createdBy: ownerJid,
    time: '08:30',
    message: 'Aviso',
  });
  assert.equal(notLinked.reason, 'GROUP_NOT_LINKED');

  const valid = await fixture.manager.createSchedule({
    groupId: groupA,
    identity: owner,
    createdBy: ownerJid,
    time: '08:30',
    message: 'Reunião em cinco minutos',
  });
  assert.equal(valid.ok, true);
  assert.match(valid.schedule.scheduleId, /^MSG-[A-F0-9]{8}$/);
  assert.equal(fixture.calls.connections, 1);
  assert.equal(fixture.calls.subscriptionFactories, 1);
  assert.equal(fixture.calls.scheduleFactories, 1);
});

test('bloqueia assinatura vencida ou sem número dedicado', async () => {
  const expired = createFixture({
    subscriptions: [subscription({ status: 'expired' })],
  });
  const expiredResult = await expired.manager.createSchedule({
    groupId: groupA, identity: owner, createdBy: ownerJid,
    time: '08:30', message: 'Aviso',
  });
  assert.equal(expiredResult.reason, 'SUBSCRIPTION_INACTIVE');

  const noNumber = createFixture({
    subscriptions: [subscription({ dedicatedNumber: null })],
  });
  const numberResult = await noNumber.manager.createSchedule({
    groupId: groupA, identity: owner, createdBy: ownerJid,
    time: '08:30', message: 'Aviso',
  });
  assert.equal(numberResult.reason, 'DEDICATED_NUMBER_REQUIRED');
});

test('limita a dez agendas ativas por grupo', async () => {
  const seeds = Array.from({ length: 10 }, (_, index) => ({
    _id: 'active-' + index,
    instanceId: instanceA,
    scheduleId: 'MSG-' + String(index).padStart(8, '0'),
    activeSlot: index + 1,
    groupId: groupA,
    message: 'Mensagem ' + index,
    time: '09:00',
    weekdays: [],
    timeZone: 'America/Sao_Paulo',
    status: 'active',
    createdBy: ownerJid,
  }));
  const fixture = createFixture({ schedules: seeds });
  const result = await fixture.manager.createSchedule({
    groupId: groupA, identity: owner, createdBy: ownerJid,
    time: '10:00', message: 'Décima primeira',
  });
  assert.equal(result.reason, 'SCHEDULE_LIMIT_REACHED');
  assert.equal(fixture.ScheduledMessage.rows.length, 10);
});

test('lista, consulta, edita, pausa, retoma e cancela somente agendas do grupo atual', async () => {
  const fixture = createFixture();
  const created = await fixture.manager.createSchedule({
    groupId: groupA, identity: owner, createdBy: ownerJid,
    time: '08:30', message: 'Primeira versão',
  });
  const scheduleId = created.schedule.scheduleId;

  const list = await fixture.manager.listSchedules({ groupId: groupA, identity: owner });
  assert.equal(list.schedules.length, 1);
  assert.equal(list.schedules[0].scheduleId, scheduleId);

  const view = await fixture.manager.getSchedule({ groupId: groupA, identity: owner, scheduleId });
  assert.equal(view.schedule.message, 'Primeira versão');

  const edit = await fixture.manager.editSchedule({
    groupId: groupA, identity: owner, scheduleId,
    time: '09:15', weekdays: [1, 3], message: 'Texto atualizado',
  });
  assert.equal(edit.schedule.time, '09:15');
  assert.deepEqual(edit.schedule.weekdays, [1, 3]);
  assert.equal(edit.schedule.message, 'Texto atualizado');

  const wrongGroup = await fixture.manager.getSchedule({
    groupId: groupB, identity: owner, scheduleId,
  });
  assert.equal(wrongGroup.reason, 'GROUP_NOT_LINKED');

  const paused = await fixture.manager.changeScheduleStatus({
    groupId: groupA, identity: owner, scheduleId, action: 'pause',
  });
  assert.equal(paused.schedule.status, 'paused');
  const duplicatePause = await fixture.manager.changeScheduleStatus({
    groupId: groupA, identity: owner, scheduleId, action: 'pause',
  });
  assert.equal(duplicatePause.reason, 'INVALID_STATUS_TRANSITION');

  const resumed = await fixture.manager.changeScheduleStatus({
    groupId: groupA, identity: owner, scheduleId, action: 'resume',
  });
  assert.equal(resumed.schedule.status, 'active');

  const cancelled = await fixture.manager.changeScheduleStatus({
    groupId: groupA, identity: owner, scheduleId, action: 'cancel',
  });
  assert.equal(cancelled.schedule.status, 'cancelled');
  assert.equal((await fixture.manager.listSchedules({ groupId: groupA, identity: owner })).schedules.length, 0);
});

test('rejeita instanceId inválido antes de abrir conexão', () => {
  assert.throws(() => createCommunityScheduledMessageManager({
    databaseManager: { async connect() { throw new Error('não deveria conectar'); } },
    instanceId: 'primary',
  }), /instanceId válido/);
});


test('concessão vitalícia agenda mensagens no número principal sem modelo de assinatura', async () => {
  const grantOwner = '5565993354137@s.whatsapp.net';
  const grantGroup = '120363431760137347@g.us';
  const rows = [];
  let subscriptionFactories = 0;
  let scheduleFactories = 0;
  const ScheduledMessage = {
    async create(value) {
      const row = { _id: 'grant-schedule-1', createdAt: now, updatedAt: now, ...value };
      rows.push(row);
      return row;
    },
  };
  const manager = createCommunityScheduledMessageManager({
    instanceId: 'community-lifetime-resenha-obscura-2',
    skipSubscriptionModel: true,
    lifetimeGroupIds: [grantGroup],
    databaseManager: { async connect() { return { name: 'primary-mock' }; } },
    subscriptionModelFactory() {
      subscriptionFactories += 1;
      throw new Error('assinatura não deveria ser consultada');
    },
    scheduledModelFactory(connection, requestedInstanceId) {
      scheduleFactories += 1;
      assert.equal(connection.name, 'primary-mock');
      assert.equal(requestedInstanceId, 'community-lifetime-resenha-obscura-2');
      return ScheduledMessage;
    },
    lifetimeGrantResolver(groupId, identity) {
      if (groupId !== grantGroup) return null;
      if (!identity.aliases.includes(grantOwner)) return { ok: false, reason: 'NOT_OWNER' };
      return { lifetimeGrant: true, ownerJid: grantOwner };
    },
    now: () => now,
    localTime: () => ({ iso: '2026-12-18', hora: 8, minuto: 30, diaSemana: 5 }),
  });

  const denied = await manager.createSchedule({
    groupId: grantGroup,
    identity: { aliases: [otherJid] },
    createdBy: otherJid,
    time: '08:30',
    message: 'Aviso',
  });
  assert.equal(denied.reason, 'NOT_OWNER');

  const unrelated = await manager.createSchedule({
    groupId: groupB,
    identity: { aliases: [grantOwner] },
    createdBy: grantOwner,
    time: '08:30',
    message: 'Aviso',
  });
  assert.equal(unrelated.reason, 'GROUP_NOT_LINKED');

  const created = await manager.createSchedule({
    groupId: grantGroup,
    identity: { aliases: [grantOwner] },
    createdBy: grantOwner,
    time: '08:30',
    message: 'Aviso vitalício',
  });
  assert.equal(created.ok, true);
  assert.equal(rows[0].groupId, grantGroup);
  assert.equal(rows[0].instanceId, 'community-lifetime-resenha-obscura-2');
  assert.equal(subscriptionFactories, 0);
  assert.equal(scheduleFactories, 1);
});
